// Binds the rules of packages/sites to the files of a version. No other server file imports that package.
import { config } from "@/lib/config";
import { invalid } from "@/lib/hosted-sites/errors";
import { makeCanonical } from "@/lib/hosted-sites/hosts";
import type { RbacQuery } from "@/lib/rbac-store";
import { getStorage } from "@/lib/storage";
import { addressOf, assetsOf, checkRecord, isMedia, jsonSchema, readRules, RULES_FILE, servesFile, spokenLocale, starter, storedLocale, typeOf, type SiteRules } from "@reslope/sites";

export { addressOf, assetsOf, checkRecord, isMedia, jsonSchema, RULES_FILE, servesFile, spokenLocale, starter, storedLocale, typeOf, type SiteRules };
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
/** The files of a version never change, so neither do its rules. */
const known = new Map<string, SiteRules>();
export async function versionRules(siteId: string, versionId: string): Promise<SiteRules> {
  const key = `${siteId}/${versionId}`, cached = known.get(key);
  if (cached) return cached;
  const { rules, files } = await versionManifest(siteId, versionId), checked = checkRules(rules, files);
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
