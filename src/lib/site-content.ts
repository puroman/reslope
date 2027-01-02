// Stores the files of a new site version. The row of the version is written later, in the transaction that checks the caller again.
import { bindBackgroundSession } from "@/lib/background-session";
import { apiAuditContext, auditRow } from "@/lib/audit";
import { versionDeclares } from "@/lib/artifact-file";
import { limits } from "@/lib/config";
import type { CapabilityDeclaration } from "@reslope/contracts/capabilities";
import { rbacQuery } from "@/lib/db";
import { invalid } from "@/lib/hosted-sites/errors";
import { createId, createSlug, type InsertVersionInput } from "@/lib/metadata-model";
import { writePublicationCreation, writePublicationVersion } from "@/lib/publication-commit";
import type { RbacQuery } from "@/lib/rbac-store";
import { checkSite, RULES_FILE, versionManifest, type SiteRules } from "@/lib/site-rules";
import { newSiteRow, stagedTree, startFollowUp } from "@/lib/sites";
import { notifySiteVersion } from "@/lib/site-events";
import { getPublisher, getStorage, safeRelativePath } from "@/lib/storage";
import type { Session, Site } from "@/lib/types";
import { assertProjectSize } from "@/lib/uploads";

export type FileMap = Record<string, string | { base64: string }>;
type Credential = Pick<Session, "id" | "userId">;
export interface Staged { siteId: string; version: InsertVersionInput; rules: SiteRules }

/** What a folder on somebody's computer holds besides the site. */
const leftOut = (path: string) => path.split("/").some(part => [".git", "node_modules", ".DS_Store", "CNAME", ".nojekyll"].includes(part));
export function decodeFiles(files: FileMap): Map<string, Uint8Array> {
  const result = new Map<string, Uint8Array>();
  for (const [name, content] of Object.entries(files)) {
    if (leftOut(name)) continue;
    const path = safeRelativePath(name);
    if (path.startsWith(".artifact-package/")) throw invalid("invalid_path", `${path} is a name that Reslope keeps for itself.`);
    if (typeof content !== "string" && !/^[A-Za-z0-9+/]*={0,2}$/.test(content.base64)) throw invalid("invalid_input", `The content of ${path} is not base64.`);
    result.set(path, Buffer.from(typeof content === "string" ? content : content.base64, typeof content === "string" ? "utf8" : "base64"));
  }
  return result;
}

const text = (bytes: Uint8Array | undefined) => bytes ? Buffer.from(bytes).toString("utf8") : null;
/** The page that the app shows for the artifact. */
function entryOf(rules: SiteRules): string {
  const { root, index } = rules.static, pages = [...rules.files].filter(file => /\.html?$/i.test(file)).sort();
  const entry = rules.routes.find(route => route.pattern.source === "/" && route.file)?.file ?? [`${root}/${index}`].find(file => rules.files.has(file)) ?? pages.find(file => file.startsWith(root + "/")) ?? pages[0];
  if (!entry) throw invalid("no_page", `A site needs at least one HTML file, such as ${root}/${index}.`);
  return entry;
}

/** Records answer to the data tools too. An author who declares no rules for them keeps them to the editors. */
function withRecords(capabilities: CapabilityDeclaration | undefined, rules: SiteRules): CapabilityDeclaration | undefined {
  return !Object.keys(rules.collections).length || capabilities?.db ? capabilities : { ...capabilities, db: { rules: [{ path: "", read: "admin", write: "admin" }] } };
}

async function store(siteId: string, files: Map<string, Uint8Array>, base: { version: string; files: string[]; drop: ReadonlySet<string> } | null, rules: SiteRules): Promise<Staged> {
  const storage = getPublisher(), id = createId("ver"), entry = entryOf(rules);
  try {
    if (base && !base.drop.size) await storage.copyVersionTree(siteId, base.version, id);
    for (const path of base?.drop.size ? base.files : []) if (!base!.drop.has(path) && !files.has(path)) await storage.writeFileToVersion(siteId, id, path, await storage.read(siteId, base!.version, path));
    if (base) for (const [path, bytes] of files) await storage.writeFileToVersion(siteId, id, path, bytes);
    else await storage.writeVersionFiles(siteId, id, [...files].map(([relpath, bytes]) => ({ relpath, bytes })));
    const { byteSize, fileCount } = await storage.measureVersion(siteId, id);
    assertProjectSize(byteSize, limits.maxBytes);
    if (fileCount > limits.maxFiles) throw invalid("too_many_files", `A version may have up to ${limits.maxFiles} files.`);
    const { declared } = await versionDeclares(storage, siteId, id);
    return { siteId, rules, version: { id, siteId, entry, byteSize, fileCount, source: base ? "edit" : "upload", ...declared, capabilities: withRecords(declared.capabilities, rules) } };
  } catch (error) {
    await storage.removeVersion(siteId, id).catch(() => {});
    throw error;
  }
}
export async function stageFiles(siteId: string, given: FileMap): Promise<Staged> {
  const files = decodeFiles(given);
  if (!files.size) throw invalid("no_files", "Send at least one file.");
  return store(siteId, files, null, await checkSite(siteId, text(files.get(RULES_FILE)), files.keys(), async path => files.get(path) ?? null));
}
/** The files as they would be after a change, with the rules checked. Nothing is stored. */
export async function previewChange(siteId: string, version: string, change: { set: FileMap; delete: string[] }) {
  const files = decodeFiles(change.set), { rules: before, files: present } = await versionManifest(siteId, version);
  const drop = new Set(change.delete.map(path => safeRelativePath(path))), unknown = [...drop].find(path => !present.includes(path));
  if (unknown) throw invalid("file_not_found", `The version has no file ${unknown}.`);
  const names = [...new Set([...present.filter(path => !drop.has(path)), ...files.keys()])];
  return { files, present, drop, rules: await checkSite(siteId, files.has(RULES_FILE) ? text(files.get(RULES_FILE)) : drop.has(RULES_FILE) ? null : before, names, async path => files.get(path) ?? getStorage().read(siteId, version, path)) };
}
export async function stageChange(siteId: string, version: string, change: { set: FileMap; delete: string[] }): Promise<Staged> {
  const { files, present, drop, rules } = await previewChange(siteId, version, change);
  if (!files.size && !drop.size) throw invalid("nothing_to_change", "Name at least one file to set or to delete.");
  return store(siteId, files, { version, files: present, drop }, rules);
}
export async function discard({ siteId, version }: Staged): Promise<void> {
  // A commit can succeed and still report an error, for example when the connection drops.
  const tree = stagedTree(getPublisher(), siteId, version.id);
  if (!await tree.isCommitted()) await tree.remove();
}

/** The older code asks a request who sends it. This one answers with the credential that was checked here, whatever header or cookie came along. */
export function actingAs(credential: Credential, original: Request, query = "") {
  const request = new Request(new URL("/" + query, original.url));
  bindBackgroundSession(request, credential as Session);
  const audit = apiAuditContext(request, { kind: "user", userId: credential.userId, anonId: null });
  return { request, audit, by: { userId: credential.userId, tokenId: null, credential } };
}
const contextOf = (credential: Credential, original: Request, siteId: string, version: string, action: "create" | "edit") => {
  const { request, audit } = actingAs(credential, original, action === "create" ? "?start=private" : "");
  return { kind: "authorized" as const, request, audit: auditRow(audit, siteId, version, action), tokenId: null, credential };
};

export async function commitSite(q: RbacQuery, staged: Staged, title: string, credential: Credential, original: Request): Promise<{ slug: string }> {
  const context = contextOf(credential, original, staged.siteId, staged.version.id, "create"), row = await newSiteRow(staged.siteId, { ownerId: credential.userId }, { title, kind: "folder", visibility: "private" });
  let slug = createSlug();
  while ((await q("SELECT id FROM sites WHERE slug=$1", [slug])).length) slug = createSlug();
  await writePublicationCreation(q, { ...row, slug }, staged.version, context);
  return { slug };
}
export async function commitFiles(q: RbacQuery, site: Site, staged: Staged, credential: Credential, original: Request): Promise<void> {
  if (site.kind === "single") await q("UPDATE sites SET kind='folder' WHERE id=$1", [site.id]);
  await writePublicationVersion(q, site, staged.version, contextOf(credential, original, site.id, staged.version.id, "edit"));
}
export async function afterCommit({ siteId, version }: Staged): Promise<void> {
  startFollowUp(siteId, version.id);
  notifySiteVersion(siteId, version.id);
}
export const versionExists = async (siteId: string, version: string, q: RbacQuery = rbacQuery) => (await q("SELECT id FROM versions WHERE id=$1 AND site_id=$2", [version, siteId])).length > 0;
