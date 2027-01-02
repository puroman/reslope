// GET /api/v1/artifacts/:slug/preview-address gives an app or an agent one address for one version. A web view
// opens it without cookies, because the access key in it stands in for them. The key ends with the session or token that asked.
import { randomUUID } from "node:crypto";
import { errorResponse, privateJson } from "@/lib/api-http";
import { assertPresentedBearerAlive } from "@/lib/auth";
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
    const session = await resolveSession(request);
    await assertPresentedBearerAlive(request, session);
    const sent = new URL(request.url).searchParams.get("binding"), binding = sent === null ? randomUUID() : previewReaderBinding(sent);
    if (!binding) return privateJson({ error: "binding must be the one from an earlier answer", code: "invalid_binding" }, 400);

    const site = (await getSiteView((await context.params).slug))?.site;
    // With a binding, a public version gets a key too.
    const access = site && await authorizePreview(request, site, null, false, binding, true);
    const grant = access && await readScopedPreviewKey(access.key, site);
    // A visit through a link helps only the browser that made it, never a token. See openReturnVisit.
    const visit = grant?.receiptShareId && bearer(request.headers.get("authorization"));
    if (!grant || visit || (grant.sessionId && session?.id !== grant.sessionId)) return privateJson({ error: "site not found" }, 404);
    const version = await getVersion(access.versionId);
    // The page of a document without a viewer is one button that downloads the file. With one, nothing in it asks for a download, whatever was declared.
    const document = site.kind === "document" && { downloads: !hasViewer(await getStorage("website").list(site.id, access.versionId)) };
    const answer: PreviewAddress = {
      artifactId: site.id,
      url: new URL(previewBaseHref(site.slug, access.key), requestBase(request)).href,
      versionId: access.versionId,
      binding,
      expiresAt: Math.min(grant.expiresAt, ...(grant.sessionId && session ? [session.expiresAt, session.absoluteExpiresAt] : [])),
      uses: usedCapabilities({ ...version?.capabilities, ...document }),
    };
    return privateJson(answer);
  } catch (error) {
    return errorResponse(error);
  }
}
