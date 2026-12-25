import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { t } from "./i18n.js";

/** A server address that cannot be one. */
export class AddressError extends Error { override name = "AddressError"; }

export interface StoredConfig { baseUrl?: string; email?: string }

export const configDir = () => process.env.RESLOPE_CONFIG_DIR ||
  join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "reslope");
export const hostKey = (base: string) => new URL(base).host.toLowerCase().replace(/[^a-z0-9.-]/g, "_");
const profile = () => join(configDir(), "config.json");
const credential = (base: string) => join(configDir(), "tokens", hostKey(base));

function load(path: string) {
  try { return readFileSync(path, "utf8").trim() || null; }
  catch { return null; }
}

export function save(path: string, contents: string) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = path + "." + randomUUID();
  try {
    writeFileSync(temp, contents, { mode: 0o600, flag: "wx" });
    renameSync(temp, path);
  } finally { rmSync(temp, { force: true }); }
}

export function readStoredConfig(): StoredConfig {
  try { return JSON.parse(load(profile()) ?? "{}") ?? {}; }
  catch { return {}; }
}

export const writeStoredConfig = (next: StoredConfig) =>
  save(profile(), JSON.stringify({ ...readStoredConfig(), ...next }, null, 2) + "\n");
export const writeToken = (base: string, token: string) => save(credential(base), token);

function legacy(base: string) {
  const saved = readStoredConfig().baseUrl;
  try { if (!saved || hostKey(saved) === hostKey(base)) return join(configDir(), "token"); }
  catch { return; }
}

export const readToken = (base: string) => process.env.RESLOPE_TOKEN || storedToken(base);

export function storedToken(base: string): string | null {
  const current = load(credential(base));
  if (current) return current;
  const path = legacy(base);
  const token = path && load(path);
  if (!token) return null;
  writeToken(base, token);
  rmSync(path!, { force: true });
  return token;
}

export function clearToken(base: string) {
  for (const path of [credential(base), legacy(base)]) if (path) rmSync(path, { force: true });
}

export function resolveBaseUrl(explicit?: string) {
  const url = (explicit || process.env.RESLOPE_URL || readStoredConfig().baseUrl || "").trim().replace(/\/+$/, "");
  if (!url) return null;
  if (!URL.canParse(url)) throw new AddressError(t("Base URL is not a valid URL: {url}", { url }));
  if (!/^https?:$/.test(new URL(url).protocol)) throw new AddressError(t("Base URL must start with http:// or https://: {url}", { url }));
  return url;
}
