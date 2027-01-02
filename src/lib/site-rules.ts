// Binds the rules of packages/sites to the files of a version. No other server file imports that package. What can take long with the files of somebody runs in a thread.
import { availableParallelism } from "node:os";
import { config } from "@/lib/config";
import { invalid, SiteError } from "@/lib/hosted-sites/errors";
import { makeCanonical } from "@/lib/hosted-sites/hosts";
import type { RbacQuery } from "@/lib/rbac-store";
import { getStorage } from "@/lib/storage";
import { addressOf, assetsOf, BusyError, checkRecord, differences, isMedia, jsonSchema, PluginError, pool, RULES_FILE, relocateStyles, servesFile, spokenLocale, starter, StoppedError, storedLocale, typeOf, type InstalledPlugin, type Pool, type Seen, type SiteRules } from "@reslope/sites";

export { addressOf, assetsOf, checkRecord, differences, isMedia, jsonSchema, PluginError, relocateStyles, RULES_FILE, servesFile, spokenLocale, starter, storedLocale, typeOf, type InstalledPlugin, type Seen, type SiteRules };
const app = () => config.hostedSites?.app;

/** The build puts the code of a thread next to the server. */
const file = new URL(/\.ts\b/.test(import.meta.url) ? "../../packages/sites/src/worker.ts" : "./worker.mjs", import.meta.url), size = Math.min(4, Math.max(2, availableParallelism()));
// A page asks for records, and those need the rules. With threads of their own they never wait for a page.
const pages = pool(file, { size }), others = pool(file, { size });
/** Runs a task for one site or one plugin. One that takes too long is ended. */
export const inThread = (async (owner, task, input, callbacks) => (task === "page" ? pages : others).run(owner, task, input, callbacks).catch((error: Error) => {
  if (error instanceof BusyError) throw new SiteError(503, "busy", "The server is busy with other sites. Try again in a moment.");
  if (error instanceof StoppedError) throw task === "page" || task === "rules" || task === "look" ? invalid("too_slow", "This took too long and was stopped. Look for a very large list, template or Markdown text.") : new PluginError("The plugin ran too long.");
  throw error;
})) as Pool["run"];

/** With the templates of the version, whose files the caller reads. `owner` names whose work it is. */
export async function checkSite(owner: string, source: string | null, files: Iterable<string>, read: (path: string) => Promise<Uint8Array | null>): Promise<SiteRules> {
  const result = await inThread(owner, "rules", { rules: source, files: [...files], app: app() }, { file: read });
  return "rules" in result ? result.rules : refuse(result.issues);
}
function refuse(issues: { field: string; message: string }[]): never {
  throw invalid("invalid_site_rules", `${RULES_FILE} cannot be used. ${issues.slice(0, 5).map(({ field, message }) => field && !message.startsWith(field) ? `${field}: ${message}` : message).join(" ")}`, { issues });
}
export async function versionManifest(siteId: string, versionId: string): Promise<{ rules: string | null; files: string[] }> {
  const storage = getStorage(), files = await storage.list(siteId, versionId);
  return { rules: files.includes(RULES_FILE) ? Buffer.from(await storage.read(siteId, versionId, RULES_FILE)).toString("utf8") : null, files };
}
/** The files of a version never change, so neither do its rules. */
const known = new Map<string, SiteRules>();
export async function versionRules(siteId: string, versionId: string): Promise<SiteRules> {
  const key = `${siteId}/${versionId}`, cached = known.get(key);
  if (cached) return cached;
  const { rules, files } = await versionManifest(siteId, versionId), checked = await checkSite(siteId, rules, files, path => getStorage().read(siteId, versionId, path));
  if (known.size >= 200) known.delete(known.keys().next().value!);
  known.set(key, checked);
  return checked;
}
/** Refuses an upload with rules that could never be served. One without the file is an ordinary artifact. */
export async function assertUploadRules(siteId: string, versionId: string): Promise<void> {
  if (!config.hostedSites) return;
  if (await getStorage().stat(siteId, versionId, RULES_FILE) === "file") await versionRules(siteId, versionId);
}

/** The main address that the rules of the live version name, if they name one. */
export async function applyCanonical(q: RbacQuery, siteId: string, rules: SiteRules) {
  if (rules.site.canonicalHost) await makeCanonical(q, siteId, rules.site.canonicalHost);
}
