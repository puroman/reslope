// Runs the plugins that are switched on, with what each was granted. The code itself runs in packages/sites, in an engine without any way out.
import type { RecordAnswer, RecordQuery } from "@reslope/contracts/hosted-sites";
import { recordQuery } from "@reslope/contracts/site-records";
import { config } from "./config";
import { rbacQuery } from "./db";
import { conflict } from "./hosted-sites/errors";
import { findPlugin, listPlugins, type Plugin } from "./hosted-sites/plugins";
import { openSecret } from "./kept-secret";
import { SafeFetchError, safeFetch } from "./safe-fetch";
import { PluginError, runningPlugin, type InstalledPlugin } from "./site-rules";

const MAX = 256 * 1024;
export const settingBox = (plugin: string, name: string) => ({ artifactId: "plugin:" + plugin, connectorName: name, host: "plugin" });
const installed = ({ manifest, code, granted, settings }: Plugin): InstalledPlugin => ({ manifest, code, granted, settings: { ...Object.fromEntries(Object.entries(manifest.settings).flatMap(([name, { default: value }]) => value === undefined ? [] : [[name, value]])), ...settings } });
/** Without the secrets, because no page needs them. */
export const publicPlugins = async (): Promise<InstalledPlugin[]> => (await listPlugins(rbacQuery)).filter(({ enabled }) => enabled).map(plugin => installed({ ...plugin, settings: Object.fromEntries(Object.entries(plugin.settings).filter(([name]) => !plugin.manifest.settings[name]?.secret)) }));

/** The plugins of one site for its pages. Names of plugins that are off do nothing. */
export async function pagePlugins(names: readonly string[], source: { file(path: string): Promise<Uint8Array | null>; records(query: RecordQuery): Promise<RecordAnswer | null> }) {
  if (!names.length) return [];
  const all = new Map((await publicPlugins()).map(plugin => [plugin.manifest.name, plugin]));
  return names.flatMap(name => all.get(name) ?? []).map(plugin => runningPlugin(plugin, pageAccess(source)));
}
export const pageAccess = (source: { file(path: string): Promise<Uint8Array | null>; records(query: RecordQuery): Promise<RecordAnswer | null> }) => ({
  file: async (path: string) => { const found = await source.file(String(path)); return found && new TextDecoder().decode(found); },
  records: async (query: unknown) => source.records(recordQuery.parse(query)),
});

/** What plugins say about values of their own kinds, in the order of the values. A plugin that is off or fails refuses the change, because nobody could tell whether the value is right. */
export async function checkCustom(values: { use: string; value: unknown }[]): Promise<(string | null)[]> {
  const answers = new Array<string | null>(values.length).fill(null), groups = new Map<string, { use: string; value: unknown; index: number }[]>();
  for (const [index, one] of values.entries()) { const name = one.use.split("/")[0]; (groups.get(name) ?? groups.set(name, []).get(name)!).push({ ...one, index }); }
  for (const [name, group] of groups) {
    const plugin = await findPlugin(rbacQuery, name);
    if (!plugin?.enabled) throw conflict("plugin_unavailable", `The plugin "${name}" is not enabled on this server, so its fields cannot be checked.`, { plugin: name });
    const unknown = group.find(({ use }) => !Object.hasOwn(plugin.manifest.fieldTypes, use.split("/")[1]));
    if (unknown) throw conflict("plugin_unavailable", `The plugin "${name}" has no kind of field "${unknown.use.split("/")[1]}".`, { plugin: name });
    try {
      for (const [index, answer] of (await runningPlugin(installed(plugin)).validate(group.map(({ use, value }) => ({ type: use.split("/")[1], value })))).entries()) answers[group[index].index] = answer;
    } catch (error) {
      if (!(error instanceof PluginError)) throw error;
      console.error("[sites] plugin", name, error.message);
      throw conflict("plugin_failed", `The plugin "${name}" failed, so its fields cannot be checked.`, { plugin: name });
    }
  }
  return answers;
}

/** Hands one event to a plugin. It can reach the host names that the administrator allowed, and nothing else. */
export async function runEvent(name: string, payload: Record<string, unknown>, _now: number): Promise<{ ok: boolean; status: null; error: string | null }> {
  const plugin = await findPlugin(rbacQuery, name);
  if (!plugin?.enabled) return { ok: true, status: null, error: null };
  const { granted, manifest } = plugin;
  const settings = Object.fromEntries(Object.entries(plugin.settings).map(([key, value]) => [key, manifest.settings[key]?.secret ? openSecret(String(value), settingBox(name, key)) : value]));
  const request = async (address: string, options: unknown) => {
    const url = new URL(String(address)), { method = "GET", headers = {}, body } = (options ?? {}) as { method?: string; headers?: Record<string, string>; body?: string };
    if (!granted.network.includes(url.hostname)) throw new PluginError(`The plugin may not reach ${url.hostname}.`);
    if (typeof body === "string" && body.length > MAX) throw new PluginError("The request is too large.");
    try {
      const response = await safeFetch(url, { allowedHost: url.hostname, allowPrivate: config.privateDestinations.has(url.hostname), method: String(method), headers, body: body === undefined ? undefined : String(body), timeoutMs: 10_000, maxBytes: MAX });
      return { status: response.status, body: await response.text() };
    } catch (error) {
      if (error instanceof SafeFetchError && error.status) return { status: error.status, body: "" };
      throw new PluginError(error instanceof SafeFetchError ? error.message : "The request could not be made.");
    }
  };
  try {
    await runningPlugin({ ...installed(plugin), settings: { ...installed(plugin).settings, ...settings } }, { request }).event(payload as never);
    return { ok: true, status: null, error: null };
  } catch (error) {
    if (!(error instanceof PluginError)) throw error;
    return { ok: false, status: null, error: error.message };
  }
}
