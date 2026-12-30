import { launchIdentity, readLaunchLookup } from "@reslope/contracts/launch";
import { errorResponse, privateJson } from "@/lib/api-http";
import { assertPresentedBearerAlive } from "@/lib/auth";
import { sha256hex } from "@/lib/crypto";
import { getSite } from "@/lib/db-sites";
import { checkRateLimit } from "@/lib/ratelimit";
import { getReadableView } from "@/lib/read-view";
import { resolveSession } from "@/lib/session";
import { shareTokenFromRequest } from "@/lib/share";

type Destination = { slug: string } | { id: string; account: string };

const missing = () => privateJson({ error: "Shortcut unavailable" }, 404);

// This is a discriminator, never a capability. A visit must still pass the reader's
// current session, publication policy and access checks, including after a move.
const binding = (userId: string, id: string) => sha256hex(launchIdentity(userId, id));

export async function launch(request: Request, destination: Destination): Promise<Response> {
  try {
    checkRateLimit(request);
    const session = await resolveSession(request);
    await assertPresentedBearerAlive(request, session);
    if (!session) return privateJson({ error: "Sign in to open this shortcut" }, 401);
    // A shortcut cannot be created from a share key or pinned to an old revision.
    if (new URL(request.url).search || shareTokenFromRequest(request) || request.headers.has("x-edit-token")) return missing();
    if ("id" in destination && (destination.id.length > 100 ||
      binding(session.userId, destination.id) !== destination.account)) return missing();

    const slug = "slug" in destination ? destination.slug : (await getSite(destination.id))?.slug;
    if (!slug) return missing();
    const view = await getReadableView(request, slug);
    if (!view?.readable || view.session?.userId !== session.userId || view.site.takenDownAt ||
      view.version.id !== view.site.currentVersionId) return missing();
    const { id } = view.site;
    const result = readLaunchLookup({ id, slug, versionId: view.version.id, account: binding(session.userId, id) },
      "id" in destination ? destination : undefined);
    if (!result) return missing();
    // A native client may name the reader only after this fresh access check.
    return privateJson("id" in destination ? { ...result, title: view.site.title, kind: view.site.kind } : result);
  } catch (error) {
    const response = errorResponse(error);
    response.headers.set("cache-control", "private, no-store");
    return response;
  }
}
