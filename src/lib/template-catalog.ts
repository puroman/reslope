import type { TemplateDetail, TemplateList, TemplateSummary } from "@reslope/contracts/templates";
import { AuthError, EditForbiddenError } from "@/lib/auth";
import { assertSessionCurrent } from "@/lib/authorized-commit";
import { sha256hex } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import { getSiteBySlug, getVersion } from "@/lib/db-sites";
import { candidates, membership, workspaceOf, workspaces } from "@/lib/db-templates";
import { SourceChangedError } from "@/lib/errors";
import { publicationPolicy } from "@/lib/publication-policy";
import { isTokenSession } from "@/lib/publish-token";
import { readAccess, readableForkVersion } from "@/lib/share";
import { setting } from "@/lib/settings";
import { getSiteView } from "@/lib/sites";
import { getStorage, safeRelativePath } from "@/lib/storage";
import { capabilityNames, searchTemplates, type Audience, type Search } from "@/lib/template-library";
import { starters } from "@/lib/template-library/starters";
import { tokenHas } from "@/lib/token-powers";
import type { Session, Site, Version } from "@/lib/types";

export type Access = Audience & { session: Session; request: Request };

export async function access(request: Request, session: Session | null, sourceSlug?: string): Promise<Access> {
  if (!session) throw new AuthError("Sign in to use templates.");
  await assertSessionCurrent(rbacQuery, session);
  let requested = request.headers.get("x-artifact-tenant");
  if (requested === null && sourceSlug) {
    const site = await getSiteBySlug(sourceSlug);
    if (!site || site.ownerId !== session.userId) missing();
    requested = site.tenantId;
  }
  const workspace = await membership(session.userId, requested);
  if (!workspace || session.guest) throw new EditForbiddenError("Active workspace membership required.");
  const { workspaceId, workspaceName, admin } = workspace;
  const canPublishWorkspace = admin && (!isTokenSession(session) || await tokenHas(session, "workspaces"));
  return { request, session, userId: session.userId, workspaceId, workspaceName, canPublishWorkspace };
}

/** The address of one template works for every member of its workspace, whichever workspace is their default. A named workspace wins.
 * Whoever may not see a saved template gets the same 404 as for one that does not exist, also if their default workspace is closed. */
export async function accessTemplate(request: Request, session: Session | null, id: string): Promise<Access> {
  if (!session || request.headers.has("x-artifact-tenant") || builtin(id)) return access(request, session);
  const home = await workspaceOf(session.userId, id), headers = new Headers(request.headers);
  if (home) headers.set("x-artifact-tenant", home);
  try {
    return await access(home ? new Request(request, { headers }) : request, session);
  } catch (error) {
    if (error instanceof EditForbiddenError) missing();
    throw error;
  }
}

export async function current(actor: Access) {
  const checked = await access(actor.request, actor.session);
  if (checked.workspaceId !== actor.workspaceId) throw new EditForbiddenError("The active workspace changed.");
  return checked;
}

export function missing(): never {
  throw Object.assign(new Error("Template or source not found."), { statusCode: 404 });
}

export function requirePublisher(actor: Access) {
  if (!actor.canPublishWorkspace) throw new EditForbiddenError("Publishing requires workspace administrator access. Personal tokens also need the workspaces scope.");
}

const info = ({ workspaceName, workspaceId, canPublishWorkspace }: Access) => ({ workspaceName, workspaceId, canPublishWorkspace });
const builtins = starters.map(starter => {
  const { id, title, description, aliases, instructions, previewHtml, files, capabilities = {} } = starter;
  const names = Object.keys(files).map(path => safeRelativePath(path));
  const summary: TemplateSummary = {
    id: "builtin-" + id, title, description, aliases, scope: "builtin", canManage: false,
    kind: names.length === 1 ? "single" : "folder", versionId: sha256hex(JSON.stringify([files, capabilities])),
    capabilities: capabilityNames(capabilities), matches: [],
  };
  const detail: TemplateDetail = {
    ...summary, instructions, files: names, entry: "index.html", fileCount: names.length,
    byteSize: Object.values(files).reduce((total, file) => total + Buffer.byteLength(file), 0), previewHtml,
  };
  return { starter, summary, detail };
});

export const builtin = (id: string) => setting("builtinTemplates") === "on" ? builtins.find(b => b.summary.id === id) : undefined;

async function readable(actor: Access, site: Site, versionId: string) {
  if (site.tenantId !== actor.workspaceId || site.deletedAt || site.takenDownAt || site.draft || site.lifecycleState !== "active") return false;
  const { request, session } = actor;
  // An administrator's reason for an exceptional download is never a catalog permission.
  if (await readAccess(request, site, session, false) === "admin") return false;
  return await readableForkVersion(request, site, session, versionId) === versionId;
}

export async function owned(actor: Access, slug: string, reviewed?: string) {
  const source = await getSiteView(slug);
  if (!source || source.site.ownerId !== actor.userId || !await readable(actor, source.site, source.version.id)) missing();
  if (reviewed && reviewed !== source.version.id) throw new SourceChangedError();
  return source;
}

type RecordEntry = Awaited<ReturnType<typeof candidates>>[number];
function summaryOf({ metadata, site, capabilities, portrait }: RecordEntry): TemplateSummary {
  const { instructions: _, ...fields } = metadata;
  return { ...fields, ...portrait, kind: site.kind, capabilities: capabilityNames(capabilities), matches: [] };
}

/** The joined account owns the history or has a tenant grant to the current snapshot.
 * Ask the regular version policy for every projection. Other rights require full resolution. */
async function listed(actor: Access, entry: RecordEntry) {
  const { site, metadata } = entry;
  if (!actor.request.headers.has("x-management-reason") &&
    (site.ownerId === actor.userId || entry.memberGrant && metadata.versionId === site.currentVersionId)) {
    const shown = await publicationPolicy.readerSite(actor.request, site);
    if (shown === site) return publicationPolicy.allowsRequestVersion(actor.request, site, metadata.versionId);
  }
  return readable(actor, site, metadata.versionId);
}

async function resolve(actor: Access, entry: RecordEntry) {
  const { metadata, site } = entry;
  if (!await readable(actor, site, metadata.versionId)) return;
  const version = await getVersion(metadata.versionId);
  if (!version || version.siteId !== site.id) return;
  return { entry, summary: summaryOf(entry), version, site, instructions: metadata.instructions };
}

export async function saved(actor: Access, id: string) {
  const [entry] = await candidates(actor, id);
  return entry && await resolve(actor, entry) || missing();
}

export async function list(actor: Access, filter: Search): Promise<TemplateList> {
  const builtinTemplates = setting("builtinTemplates") === "on";
  const summaries = builtinTemplates ? builtins.map(b => b.summary) : [];
  if (filter.scope !== "builtin") {
    for (const entry of await candidates(actor)) {
      if (filter.scope && filter.scope !== entry.metadata.scope) continue;
      if (await listed(actor, entry)) summaries.push(summaryOf(entry));
    }
  }
  return { ...info(actor), builtinTemplates, workspaces: await workspaces(actor.userId), ...searchTemplates(summaries, filter) };
}

export async function manifest(site: Site, version: Version) {
  const mode = version.packageMeta ? "package" : "website";
  const paths = await getStorage(mode).list(site.id, version.id);
  const files = paths.map(path => safeRelativePath(path, mode));
  return { sourceSlug: site.slug, entry: safeRelativePath(version.entry, mode), files, fileCount: files.length, byteSize: version.byteSize };
}

export async function inspect(actor: Access, id: string): Promise<TemplateDetail> {
  const { workspaceId, workspaceName } = actor;
  const starter = builtin(id);
  if (starter) return { ...starter.detail, workspaceId, workspaceName };
  const { site, version } = await saved(actor, id);
  const files = await manifest(site, version);
  const { summary, instructions } = await saved(await current(actor), id);
  return { ...summary, ...files, instructions, workspaceId, workspaceName };
}

export async function source(actor: Access, slug: string) {
  const { site, version } = await owned(actor, slug);
  const files = await manifest(site, version);
  const checked = await access(actor.request, actor.session, slug);
  if (checked.workspaceId !== actor.workspaceId) missing();
  await owned(checked, slug, version.id);
  return {
    ...info(checked), ...files, id: "", title: site.title, description: "", aliases: [], instructions: "", matches: [],
    scope: "personal", kind: site.kind, versionId: version.id, canManage: true, capabilities: capabilityNames(version.capabilities),
  } satisfies TemplateDetail & ReturnType<typeof info>;
}
