import { config, environmentSettings as SETTINGS, environmentValue } from "./config";
import { describeChange, parse, policyView, type PolicySettings, type SettingKey } from "./administration/policy";
import { onDbCloseForTests, rbacTransaction } from "./db";
import { listSettings } from "./db-admin";
import { BadRequestError } from "./errors";

export { SETTINGS, type PolicySettings, type SettingKey };
export type CreatePolicy = PolicySettings["createPolicy"];
export type AnonymousSites = PolicySettings["anonymousSites"];
export type Visibility = PolicySettings["defaultVisibility"];
export const GLOBAL_SCOPE = "global";
export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];
export interface SettingView {
  key: SettingKey;
  kind: (typeof SETTINGS)[SettingKey]["kind"];
  options?: readonly string[];
  value: string | number;
  source: "console" | "environment";
  envValue: string | number;
  env: string;
  updatedAt: number | null;
}

type Entry = { original: unknown; updatedAt: number; value?: string | number };
function decode(rows: { key: string; value: string; updatedAt: number }[]) {
  const entries = new Map<SettingKey, Entry>();
  for (const { key: name, value, updatedAt } of rows) {
    if (!Object.hasOwn(SETTINGS, name)) continue;
    const key = name as SettingKey;
    let original: unknown;
    try { original = JSON.parse(value); } catch { continue; }
    const entry: Entry = { original, updatedAt };
    entries.set(key, entry);
    try { entry.value = parse(key, SETTINGS[key], original); } catch { /* Preserve metadata for incompatible rows. */ }
  }
  return entries;
}

let cache = decode([]);
let expires = 0;
let pending: Promise<void> | undefined;
function invalidate() { pending = undefined; expires = 0; }
onDbCloseForTests(() => { invalidate(); cache.clear(); });

export async function refreshSettings(): Promise<void> {
  if (pending) return pending;
  const load = listSettings(GLOBAL_SCOPE).then(rows => {
    if (load !== pending) return;
    cache = decode(rows);
    expires = Date.now() + 30000;
  }).finally(() => { if (load === pending) pending = undefined; });
  pending = load;
  return load;
}
export function setting<K extends SettingKey>(key: K, refresh = true): PolicySettings[K] {
  if (refresh && Date.now() >= expires) void refreshSettings().catch(() => {});
  // Rows restored from a hosted server must not open a local one, which has no console to change them.
  const saved = config.localMode ? undefined : cache.get(key)?.value;
  return (saved ?? environmentValue(key)) as PolicySettings[K];
}
export const policy = policyView(key => setting(key));
export const bootPolicy = policyView(key => setting(key, false));

export async function describeSettings(): Promise<SettingView[]> {
  await refreshSettings();
  return SETTING_KEYS.map(key => {
    const { env, kind } = SETTINGS[key];
    const row = cache.get(key);
    const envValue = environmentValue(key);
    return { key, kind, env, envValue, updatedAt: row?.updatedAt ?? null,
      ...(kind === "enum" ? { options: SETTINGS[key].options } : {}),
      source: row?.value === undefined ? "environment" : "console", value: row?.value ?? envValue };
  });
}

type Values = Partial<Record<SettingKey, unknown>>;
export async function updateSettings(values: Values, updatedBy: string | null): Promise<SettingKey[]> {
  return saveSettings(values, updatedBy);
}

export async function saveSettings(values: Values, updatedBy: string | null, log?: (summary: string) => Promise<void>) {
  const edits = Object.entries(values).map(([name, input]) => {
    const key = name as SettingKey;
    if (!Object.hasOwn(SETTINGS, key) || SETTINGS[key].editor !== "admin") throw new BadRequestError(`Unknown setting: ${name}`);
    return { key, value: input == null || input === "" ? null : parse(key, SETTINGS[key], input) };
  });
  // Read through the transaction, since listSettings uses a separate pool connection.
  const keys = await rbacTransaction(async q => {
    const rows = await q("SELECT key,value,updated_at FROM settings WHERE scope=$1", [GLOBAL_SCOPE]);
    const current = decode(rows.map(row => ({ key: String(row.key), value: String(row.value), updatedAt: Number(row.updated_at) })));
    const changes = new Map<SettingKey, string>();
    const now = Date.now();
    for (const { key, value } of edits) {
      const row = current.get(key);
      if (value === null ? !row : row?.original === value) continue;
      if (value === null) await q("DELETE FROM settings WHERE scope=$1 AND key=$2", [GLOBAL_SCOPE, key]);
      else await q(`INSERT INTO settings (scope,key,value,updated_by,updated_at) VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT (scope,key) DO UPDATE SET value=$3,updated_by=$4,updated_at=$5`,
        [GLOBAL_SCOPE, key, JSON.stringify(value), updatedBy, now]);
      changes.set(key, describeChange(key, SETTINGS[key].kind, row?.value ?? environmentValue(key), value, environmentValue(key)));
    }
    if (changes.size) await log?.([...changes.values()].join(", ").slice(0, 500));
    return [...changes.keys()];
  });
  invalidate();
  await refreshSettings();
  return keys;
}
