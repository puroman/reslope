import { markKey } from "@reslope/contracts/editor/protocol";
import { markEditableText } from "@reslope/contracts/editor/text-writeback";
import { config } from "@/lib/config";
import { getVersion } from "@/lib/db-sites";
import { createId } from "@/lib/metadata-model";
import { injectVisualEditor, withConnectSrcMeta } from "@/lib/preview";
import { previewBaseHref } from "@/lib/preview-key";
import { getStorage } from "@/lib/storage";
import type { Site, Version } from "@/lib/types";

export interface EditFrameRefusal {
  ok: false;
  status: 400 | 404 | 409;
  error: string;
  code?: "unknown_version" | "not_html" | "empty_entry";
}

export type EditFrameResult = { ok: true; body: string; nonce: string; versionId: string } | EditFrameRefusal;

const refuse = (status: EditFrameRefusal["status"], error: string, code?: EditFrameRefusal["code"]): EditFrameRefusal =>
  ({ ok: false, status, error, code });

/** Builds the page the editor shows for one version. The caller must already have checked who is asking. */
export async function buildEditFrame(
  { site, version: current }: { site: Site; version: Version },
  slug: string,
  requestedVersion: string | null,
  resourceKey: string | null = null,
  runtime?: { binding?: string; origin: string },
): Promise<EditFrameResult> {
  if (site.kind === "document") return refuse(400, "Document sites cannot be edited online; re-upload to publish a new version");
  const version = requestedVersion && requestedVersion !== current.id ? await getVersion(requestedVersion) : current;
  if (version?.siteId !== site.id) return refuse(404, "The specified version does not belong to this site or no longer exists", "unknown_version");
  if (!/\.html?$/i.test(version.entry)) return refuse(409, "The site entry is not HTML; only source editing is available", "not_html");
  const bytes = await getStorage().read(site.id, version.id, version.entry).catch(() => null);
  const source = bytes ? Buffer.from(bytes).toString("utf8") : "";
  if (!source.trim()) return refuse(409, "The entry file is empty; only source editing is available", "empty_entry");

  const nonce = createId("nonce");
  const page = injectVisualEditor(markEditableText(source, markKey(nonce)), previewBaseHref(slug, resourceKey), nonce, runtime?.binding, runtime?.origin);
  return { ok: true, body: withConnectSrcMeta(page, config.cspConnectSrc), nonce, versionId: version.id };
}
