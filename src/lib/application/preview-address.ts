// GET /api/v1/artifacts/:slug/preview-address gives an app one address for one version. A web view
// opens it without cookies, because the access key in it stands in for them.
import { randomUUID } from "node:crypto";
import { errorResponse, privateJson } from "@/lib/api-http";
import { getVersion } from "@/lib/db-sites";
import { hasViewer } from "@/lib/documents/pages";
import { authorizePreview, previewReaderBinding } from "@/lib/preview-access";
import { previewBaseHref, readScopedPreviewKey } from "@/lib/preview-key";
import { requestBase } from "@/lib/public-base";
import { resolveSession } from "@/lib/session";
import { bearer } from "@/lib/sign-in/credentials";
import { getSiteView } from "@/lib/sites";
import { getStorage } from "@/lib/storage";
import type { PreviewAddress } from "@reslope/contracts/browser";
import { usedCapabilities } from "@reslope/contracts/capabilities";

export async function GET(request: Request, context: { params: Promise<{ slug: string }> }): Promise<Response> {
  try {
    // Both refusals come before the artifact is looked up, so they say nothing about it.
    if (bearer(request.headers.get("authorization"))) {
      return privateJson({ error: "An address needs a web session, because one made with a token would end when the token is renewed. Open a session with POST /api/v1/auth/app-session.", code: "session_required" }, 403);
    }
    const sent = new URL(request.url).searchParams.get("binding"), binding = sent === null ? randomUUID() : previewReaderBinding(sent);
    if (!binding) return privateJson({ error: "binding must be the one from an earlier answer", code: "invalid_binding" }, 400);

    const site = (await getSiteView((await context.params).slug))?.site;
    // With a binding, a public version gets a key too.
    const access = site && await authorizePreview(request, site, null, false, binding, true);
    const grant = access && await readScopedPreviewKey(access.key, site);
    const session = grant?.sessionId ? await resolveSession(request) : null;
    if (!grant || (grant.sessionId && session?.id !== grant.sessionId)) return privateJson({ error: "site not found" }, 404);
    const version = await getVersion(access.versionId);
    // The page of a document without a viewer is one button that downloads the file. With one, nothing in it asks for a download, whatever was declared.
    const document = site.kind === "document" && { downloads: !hasViewer(await getStorage("website").list(site.id, access.versionId)) };
    const answer: PreviewAddress = {
      artifactId: site.id,
      url: new URL(previewBaseHref(site.slug, access.key), requestBase(request)).href,
      versionId: access.versionId,
      binding,
      expiresAt: Math.min(grant.expiresAt, session?.expiresAt ?? Infinity, session?.absoluteExpiresAt ?? Infinity),
      uses: usedCapabilities({ ...version?.capabilities, ...document }),
    };
    return privateJson(answer);
  } catch (error) {
    return errorResponse(error);
  }
}
