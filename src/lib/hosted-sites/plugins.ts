// The plugins of this server: their code, what the administrator allowed each of them, and which live sites use them.
import type { PluginCapabilities, PluginManifest, PluginSettings } from "@reslope/contracts/site-plugins";
import type { Row } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { missing } from "./errors";
import { bump, type By } from "./publishing";

export interface Plugin {
  name: string; manifest: PluginManifest; code: string;
  /** The fingerprint of the code. */
  hash: string;
  /** Secrets are stored as the caller made them. */
  settings: PluginSettings;
  granted: PluginCapabilities; enabled: boolean; installedAt: number; updatedAt: number;
}
export const NOTHING: PluginCapabilities = { files: false, records: false, network: [] };
const toPlugin = (row: Row): Plugin => ({
  name: String(row.name), manifest: JSON.parse(String(row.manifest)), code: String(row.code), hash: String(row.hash), settings: JSON.parse(String(row.settings)), granted: { ...NOTHING, ...JSON.parse(String(row.granted)) },
  enabled: Number(row.enabled) === 1, installedAt: Number(row.installed_at), updatedAt: Number(row.updated_at),
});
export const listPlugins = async (q: RbacQuery) => (await q("SELECT * FROM hosted_sites_plugins ORDER BY name")).map(toPlugin);
export async function findPlugin(q: RbacQuery, name: string, lock = "") {
  const [row] = await q("SELECT * FROM hosted_sites_plugins WHERE name=$1" + lock, [name]);
  return row ? toPlugin(row) : null;
}
export async function pluginOf(q: RbacQuery, name: string, lock = "") {
  const found = await findPlugin(q, name, lock);
  if (!found) throw missing("Plugin");
  return found;
}
export async function savePlugin(q: RbacQuery, plugin: Plugin, by: By) {
  await q(`INSERT INTO hosted_sites_plugins(name,manifest,code,hash,settings,granted,enabled,installed_by,credential_id,installed_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
    ON CONFLICT(name) DO UPDATE SET manifest=excluded.manifest,code=excluded.code,hash=excluded.hash,settings=excluded.settings,granted=excluded.granted,enabled=excluded.enabled,installed_by=excluded.installed_by,credential_id=excluded.credential_id,updated_at=excluded.updated_at`,
  [plugin.name, JSON.stringify(plugin.manifest), plugin.code, plugin.hash, JSON.stringify(plugin.settings), JSON.stringify(plugin.granted), Number(plugin.enabled), by.userId, by.credentialId, plugin.installedAt, plugin.updatedAt]);
  await refresh(q, plugin.name);
}
export async function removePlugin(q: RbacQuery, name: string) {
  await refresh(q, name);
  await q("DELETE FROM hosted_sites_plugins WHERE name=$1", [name]);
}
/** Pages that a plugin had a part in end with every change of it. */
async function refresh(q: RbacQuery, name: string) {
  for (const { site_id } of await q("SELECT site_id FROM hosted_sites_plugin_uses WHERE plugin=$1 ORDER BY site_id", [name])) await bump(q, String(site_id));
}
/** The plugins that the live version of a site names. */
export async function setPluginUses(q: RbacQuery, siteId: string, names: readonly string[]) {
  await q("DELETE FROM hosted_sites_plugin_uses WHERE site_id=$1", [siteId]);
  for (const name of names) await q("INSERT INTO hosted_sites_plugin_uses(site_id,plugin) VALUES($1,$2)", [siteId, name]);
}
export async function pluginUses(q: RbacQuery): Promise<Map<string, string[]>> {
  const uses = new Map<string, string[]>();
  for (const { plugin, slug } of await q("SELECT u.plugin,s.slug FROM hosted_sites_plugin_uses u JOIN sites s ON s.id=u.site_id ORDER BY s.slug")) uses.set(String(plugin), [...uses.get(String(plugin)) ?? [], String(slug)]);
  return uses;
}
/** What the manifest asks for and nobody allowed. Without any of it the plugin may run. */
export function notGranted({ capabilities: wanted }: PluginManifest, granted: PluginCapabilities): string[] {
  return [...(["files", "records"] as const).filter(name => wanted[name] && !granted[name]), ...wanted.network.filter(host => !granted.network.includes(host)).map(host => "network:" + host)];
}
