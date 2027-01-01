import { PACKAGE_ORIGINAL } from "@reslope/contracts/package-contract";
import { recordAdminAction, resolveAdmin } from "@/lib/admin";
import { json } from "@/lib/api-http";
import { rbacQuery } from "@/lib/db";
import { getVersion } from "@/lib/db-sites";
import { managementReason } from "@/lib/management-reason";
import { sessionReceiptShare } from "@/lib/notifications/receipts";
import { versionStream } from "@/lib/package-processing";
import { publicationPolicy } from "@/lib/publication-policy";
import type { RbacQuery } from "@/lib/rbac-store";
import { managementRole, recordRbacAudit } from "@/lib/rbac-access";
import { ARCHIVE_TYPES, downloadHeaders, type Download } from "@/lib/reading/download";
import { getReadableView, refuseView } from "@/lib/read-view";
import { canReadVersion, readAccess, shareTokenFromRequest } from "@/lib/share";
import { resolveSession } from "@/lib/session";
import { bearer } from "@/lib/sign-in/credentials";
import { exportSiteZip, getSiteView } from "@/lib/sites";
import { getStorage, safeRelativePath } from "@/lib/storage";
import { auditor } from "@/lib/token-powers";
import { CHUNK_BYTES } from "./staged-upload";
import type { Session, Site, Version } from "@/lib/types";
import { versionCapabilities } from "@/lib/version-capabilities";

export const siteMissing = () => json({ error: "site not found" }, 404);
export const versionMissing = () => json({ error: "version not accessible" }, 404);

export interface ExportedVersion {
  site: Site;
  session: Session | null;
  /** Null when the caller may read it but this site has no such version. */
  version: Version | null;
  audit(q?: RbacQuery): Promise<void>;
}

/**
 * Records that somebody took the files of an artifact which they can read only because they administer its workspace or the
 * server. The workspace keeps a reason that was given. The server's log, which the owner sees too, has its own administrators.
 */
export async function recordSourceTaken(request: Request, site: Site, session: Session | null, q: RbacQuery = rbacQuery) {
  const reason = managementReason(request);
  if (reason && await managementRole(request, site, session)) {
    await recordRbacAudit(q, site.tenantId, auditor(session), "site.source.export", site.id, reason);
  }
  const admin = await resolveAdmin(request, session);
  if (admin?.kind !== "user" || await readAccess(request, site, session, false) !== "admin") return;
  await recordAdminAction(request, admin, "site.download", { id: site.id, kind: "site" }, reason ?? (site.takenDownAt ? "taken down" : site.visibility));
}

/** The version a download names, or the answer for a caller who may not read it. */
export async function openExport(request: Request, slug: string, names: (query: URLSearchParams) => string | null): Promise<ExportedVersion | Response> {
  const view = await getReadableView(request, slug, { audit: false });
  if (!view?.readable) return refuseView(view);
  const { site, session } = view;
  const versionId = names(new URL(request.url).searchParams) || view.version.id;
  if (!await canReadVersion(request, site, versionId, session)) return versionMissing();
  const version = await getVersion(versionId);
  return {
    site, session, version: version?.siteId === site.id ? version : null,
    audit: q => recordSourceTaken(request, site, session, q),
  };
}

/**
 * The version an app shows to somebody who may read it only through a link they once wrote through. The app has no token of
 * that link, so its receipt alone decides, as in `authorizePreview`. The preview address refuses a bearer here too. Only for one file of it.
 */
export async function openReturnVisit(request: Request, slug: string, versionId: string | null): Promise<ExportedVersion | null> {
  // A supplied link must stand on its own.
  if (!versionId || bearer(request.headers.get("authorization")) || shareTokenFromRequest(request)) return null;
  const stored = (await getSiteView(slug))?.site, version = await getVersion(versionId);
  if (!stored || version?.siteId !== stored.id) return null;
  const site = await publicationPolicy.readerSite(request, stored), session = await resolveSession(request);
  if (!await publicationPolicy.allowsRequestVersion(request, site, versionId) || !await sessionReceiptShare(site, versionId, session)) return null;
  return { site, session, version, audit: q => recordSourceTaken(request, site, session, q) };
}

export function chunk(versionId: string, offset: number, { bytes, total }: { bytes: Uint8Array; total: number }) {
  const nextOffset = offset + bytes.length;
  return { versionId, offset, total, base64: Buffer.from(bytes).toString("base64"), nextOffset, done: nextOffset >= total };
}

/** The files of a version for a client that cannot take an archive: their paths, or a range of bytes of one. */
export async function versionFiles(site: Site, { id: versionId, packageMeta, capabilities }: Version, part: { path?: string; offset?: number; length?: number }) {
  const { path, offset = 0, length = CHUNK_BYTES } = part;
  if (path === undefined) {
    const files = packageMeta?.files.map(entry => entry.path) ?? await getStorage().list(site.id, versionId);
    return { slug: site.slug, versionId, files, ...versionCapabilities(capabilities) };
  }
  const kind = packageMeta ? "package" : "website";
  return { path, ...chunk(versionId, offset, await getStorage(kind).readRange(site.id, versionId, safeRelativePath(path, kind), offset, offset + length - 1)) };
}

/** The archive a package was uploaded as, byte for byte. */
export function originalArchive(site: Site, { id, packageMeta }: Version, download: Pick<Download, "name" | "type">): Response {
  const { size } = packageMeta!.archive!;
  return new Response(versionStream(site.id, id, PACKAGE_ORIGINAL, size), { headers: downloadHeaders({ ...download, versionId: id, size }) });
}

/** A version the way it was uploaded: the original archive, or a zip of its files. */
export async function sentVersion(site: Site, version: Version): Promise<Response> {
  const archive = version.packageMeta?.archive;
  return archive ? originalArchive(site, version, { name: archive.name, type: ARCHIVE_TYPES[archive.format] }) : zippedVersion(site, version);
}

export async function zippedVersion(site: Site, version: Version): Promise<Response> {
  const zip = await exportSiteZip(site.slug, version.id);
  if (!zip) return siteMissing();
  return new Response(Buffer.from(zip.bytes), {
    headers: downloadHeaders({ name: zip.filename, type: "application/zip", versionId: zip.versionId, cache: "no-store" }),
  });
}
