import { anonIdFromRequest } from "@/lib/anon";
import { assertPresentedBearerAlive, AuthError } from "@/lib/auth";
import { resolveAuthority, resolveViewer } from "@/lib/authz";
import { csrfSafe, resolveSession } from "@/lib/session";
import type { Site } from "@/lib/types";

export class MutationOriginError extends AuthError {}

export async function assertMutationOrigin(request: Request, site?: Site) {
  const session = await resolveSession(request);
  await assertPresentedBearerAlive(request, session);
  if (site && request.headers.get("x-edit-token")) {
    const viewer = resolveViewer(request, session);
    if ((await resolveAuthority(viewer, site)).source === "anonymous-token") return;
  }
  if (csrfSafe(request) || (!site && !session && !anonIdFromRequest(request))) return;
  throw new MutationOriginError("The request must come from this site");
}
