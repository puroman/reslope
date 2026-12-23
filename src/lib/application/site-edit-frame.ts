import { EDITOR_NONCE_HEADER, EDITOR_VERSION_HEADER } from "@reslope/contracts/editor/protocol";
import { dataRuntimeProtocol } from "@reslope/contracts/artifact-data-runtime";
import { errorResponse, json } from "@/lib/api-http";
import { requirePermission } from "@/lib/authz";
import { buildEditFrame } from "@/lib/edit-frame";
import { authorizePreview, previewReaderBinding } from "@/lib/preview-access";
import { requestBase } from "@/lib/public-base";
import { canReadVersion } from "@/lib/share";
import { getSiteView } from "@/lib/sites";

export async function GET(request: Request, context: { params: Promise<{ slug: string }> }): Promise<Response> {
  try {
    const { slug } = await context.params;
    const view = await getSiteView(slug);
    if (!view) return json({ error: "site not found" }, 404);
    // Permission comes first, so a refusal never reveals whether a version exists.
    await requirePermission(request, view.site, "site.content.edit");

    const url = new URL(request.url), query = url.searchParams;
    const version = query.get("version") || query.get("v") || view.site.currentVersionId;
    query.set("v", version);
    const access = await canReadVersion(request, view.site, version) && await authorizePreview(
      new Request(url, request), view.site, null, false, previewReaderBinding(query.get(dataRuntimeProtocol.readerBindingParam)));
    if (!access) return json({ error: "version not accessible" }, 404);

    const frame = await buildEditFrame(view, slug, version, access.key, {
      binding: access.readerBinding, origin: new URL(requestBase(request)).origin,
    });
    if (!frame.ok) return json({ error: frame.error, code: frame.code }, frame.status);
    return new Response(frame.body, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "private, no-store",
        // Applies when someone opens this address directly. Inside the editor the frame's sandbox does.
        "content-security-policy": "sandbox allow-forms allow-modals allow-popups allow-scripts",
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
        [EDITOR_NONCE_HEADER]: frame.nonce,
        [EDITOR_VERSION_HEADER]: frame.versionId,
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
