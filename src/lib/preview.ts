// Binds lib/viewing to the database, storage and settings.
import { appBasePath } from "@/lib/app-path";
import { config } from "@/lib/config";
import { getSiteBySlug, getVersion } from "@/lib/db-sites";
import { previewBaseHref } from "@/lib/preview-key";
import { getStorage } from "@/lib/storage";
import { openFile, refusal, type FileRequest, type ServedFile } from "@/lib/viewing/files";
import { frameEditor } from "@/lib/viewing/page";

export { withConnectSrcMeta } from "@reslope/contracts/editor/preview-policy";
export { PREVIEW_SANDBOX_CSP, runtimeScript as artifactRuntimeBootstrap } from "@/lib/viewing/page";

export const injectVisualEditor = (html: string, base: string, nonce: string, readerBinding?: string, reader?: string) =>
  frameEditor(html, base, appBasePath(), nonce, readerBinding, reader);

/** Sends one file. The caller has already decided that this reader may see `versionId`. */
export async function servePreviewFile(slug: string, path?: string[], ask: Partial<FileRequest> & { versionId?: string } = {}): Promise<ServedFile> {
  const site = await getSiteBySlug(slug), version = site && !site.deletedAt ? await getVersion(ask.versionId ?? site.currentVersionId) : null;
  if (!site || version?.siteId !== site.id) return refusal(404, "site not found");
  const storage = getStorage(version.packageMeta ? "package" : "website"), at = [site.id, version.id] as const;
  const { kind } = site, { entry, packageMeta, capabilities } = version;
  return openFile({ kind, entry, packageMeta, capabilities, files: {
    stat: file => storage.stat(...at, file),
    size: file => storage.sizeOf(...at, file),
    read: file => storage.read(...at, file),
    readRange: (file, start, end) => storage.readRange(...at, file, start, end),
    digest: async file => storage.fileDigest?.(...at, file),
  } }, {
    path, root: previewBaseHref(slug, null), mount: appBasePath(), connectSrc: config.cspConnectSrc,
    reader: config.publicUrl ? new URL(config.publicUrl).origin : "*", ...ask,
  });
}
