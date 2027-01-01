// Binds the rules of packages/sites to the files of a version. No other server file imports that package.
import { config } from "@/lib/config";
import { conflict, invalid } from "@/lib/hosted-sites/errors";
import { makeCanonical } from "@/lib/hosted-sites/hosts";
import type { RbacQuery } from "@/lib/rbac-store";
import { getStorage } from "@/lib/storage";
import { jsonSchema, readRules, RULES_FILE, starter, typeOf, type SiteRules } from "@reslope/sites";

export { jsonSchema, RULES_FILE, starter, typeOf, type SiteRules };
const app = () => config.hostedSites?.app;

export function checkRules(source: string | null, files: Iterable<string>): SiteRules {
  const result = readRules(source, files, app());
  if ("rules" in result) return result.rules;
  const { issues } = result;
  throw invalid("invalid_site_rules", `${RULES_FILE} cannot be used. ${issues.slice(0, 5).map(({ field, message }) => field ? `${field}: ${message}` : message).join(" ")}`, { issues });
}
export async function versionManifest(siteId: string, versionId: string): Promise<{ rules: string | null; files: string[] }> {
  const storage = getStorage(), files = await storage.list(siteId, versionId);
  return { rules: files.includes(RULES_FILE) ? Buffer.from(await storage.read(siteId, versionId, RULES_FILE)).toString("utf8") : null, files };
}
export async function versionRules(siteId: string, versionId: string): Promise<SiteRules> {
  const { rules, files } = await versionManifest(siteId, versionId);
  return checkRules(rules, files);
}
/** Refuses an upload with rules that could never be served. One without the file is an ordinary artifact. */
export async function assertUploadRules(siteId: string, versionId: string): Promise<void> {
  if (!config.hostedSites) return;
  if (await getStorage().stat(siteId, versionId, RULES_FILE) === "file") await versionRules(siteId, versionId);
}

/** What has to hold before visitors see a version: valid rules, and a main address that belongs to this site. */
export async function assertServable(q: RbacQuery, siteId: string, versionId: string): Promise<SiteRules> {
  const rules = await versionRules(siteId, versionId), host = rules.site.canonicalHost;
  if (host && !(await q("SELECT host FROM hosted_sites_bindings WHERE site_id=$1 AND host=$2 AND state IN ('on','off') AND staging=0", [siteId, host])).length) {
    throw conflict("canonical_host_not_bound", `The rules name ${host} as the main address, and it is not bound to this site. Bind it first, without switching it on.`, { hostname: host });
  }
  return rules;
}
/** The main address that the rules of the live version name, if they name one. */
export async function applyCanonical(q: RbacQuery, siteId: string, rules: SiteRules) {
  if (rules.site.canonicalHost) await makeCanonical(q, siteId, rules.site.canonicalHost);
}
