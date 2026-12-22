import { randomUUID } from "node:crypto";
import path from "node:path";
import type { EditorPage, EditorSource } from "@reslope/contracts/editor";
import { planEditEntry, versionLabel } from "@reslope/contracts/editor/edit-base";
import { describePermissions } from "@/lib/authz";
import { config } from "@/lib/config";
import { artifactRuntimeBootstrap } from "@/lib/preview";
import { requestBase } from "@/lib/public-base";
import { publicationPolicy } from "@/lib/publication-policy";
import { resolveSession } from "@/lib/session";
import { canReadSite, canReadVersion, readableVersionFilter, requestShareAccess } from "@/lib/share";
import { getSiteView, listVersions } from "@/lib/sites";
import { getStorage } from "@/lib/storage";

const TEXT_EXTENSIONS = [".html", ".htm", ".css", ".js", ".mjs", ".json", ".svg", ".txt", ".md", ".xml", ".csv"];
const MAX_TEXT_BYTES = 2 * 1024 * 1024;

/** Settles which version is edited and whether this visitor may, before any file is read. */
export async function resolveEditorContext(request: Request, slug: string, requestedVersion: string | null, pick: string | null) {
  const view = await getSiteView(slug);
  if (!view) return null;
  const session = await resolveSession(request);
  const permissions = await describePermissions(request, view.site, session);
  const readable = await canReadSite(request, view.site, session);
  const presentation = await publicationPolicy.readerSite(request, view.site);
  const mayEdit = permissions.canEditContent && readable;
  const link = await requestShareAccess(request, view.site, session);
  // A share link offers the version it is pinned to, or else the current and official ones.
  let versions = (mayEdit && await listVersions(slug) || [])
    .filter(version => !link || (link.versionId ? version.id === link.versionId : version.current || version.official));
  const plan = planEditEntry({
    versions, currentVersionId: view.version.id, currentEntry: view.version.entry, requestedVersion, forcePicker: pick === "1",
  });
  const base = plan.step === "editor" ? versions.find(version => version.id === plan.baseVersionId) ?? view.version : null;
  let allowed = false;
  if (mayEdit && base) {
    allowed = await canReadVersion(request, view.site, base.id, session);
  } else if (mayEdit) {
    const canRead = await readableVersionFilter(request, view.site, session);
    versions = versions.filter(version => canRead(version.id));
    allowed = versions.length > 0;
  }
  return { view, request, readable, presentation, versions, plan, base, allowed };
}

export async function editorPage(context: NonNullable<Awaited<ReturnType<typeof resolveEditorContext>>>): Promise<EditorPage> {
  const { view, request, readable, presentation: { title }, versions, plan, base, allowed } = context;
  if (!allowed) return { mode: "denied", readable };
  if (view.site.kind === "document" || view.version.packageMeta || base?.packageMeta) return { mode: "reader" };
  const { slug, kind, id: siteId, currentVersionId: latestVersionId, officialVersionId } = view.site;
  if (!base) {
    return { mode: "picker", picker: {
      slug, title, kind, currentVersionId: view.version.id, currentEntry: view.version.entry, notice: "notice" in plan ? plan.notice : null,
      versions: versions.map(({ id, entry, current, official, number, createdAt, fileCount, byteSize, source }) =>
        ({ id, entry, current, official, number, createdAt, fileCount, byteSize, source })),
    } };
  }
  const { id: versionId, entry, createdAt } = base, folder = kind === "folder";
  const paths = folder ? await getStorage().list(siteId, versionId) : [entry];
  const files = await Promise.all(paths.map(file => readSource(siteId, versionId, file, folder)));
  const officialBase = versionId === officialVersionId, binding = randomUUID();
  return { mode: "source", source: {
    slug, title, kind, entry, versionId, files, latestVersionId, officialBase, canEdit: allowed,
    canPickVersion: versions.length > 1, connectSrc: [...config.cspConnectSrc],
    ...(base.capabilities.db && { forkData: true }),
    dataRuntime: { binding, ...(!folder && { bootstrap: artifactRuntimeBootstrap(binding, previewOrigin(request)) }) },
    ...((versionId !== view.version.id || officialBase) && { baseVersion: { id: versionId, label: versionLabel(versions, versionId), createdAt } }),
  } };
}

async function readSource(siteId: string, versionId: string, file: string, folder: boolean): Promise<EditorSource["files"][number]> {
  const locked = { path: file, content: "", editable: false };
  if (folder && !TEXT_EXTENSIONS.includes(path.extname(file).toLowerCase())) return locked;
  const bytes = await getStorage().read(siteId, versionId, file);
  if (folder && bytes.byteLength > MAX_TEXT_BYTES) return locked;
  return { path: file, content: Buffer.from(bytes).toString("utf8"), editable: true };
}

/** The address the browser uses can differ from ours behind a proxy, so the editor may name it. */
function previewOrigin(request: Request): string {
  const named = new URL(request.url).searchParams.get("preview_origin"), url = named && URL.parse(named);
  return url && /^https?:$/.test(url.protocol) && url.origin === named ? named : new URL(requestBase(request)).origin;
}
