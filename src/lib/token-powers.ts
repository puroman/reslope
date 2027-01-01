import { getPublishToken } from "@/lib/db-accounts";
import { SCOPE_WRITE } from "@/lib/delegation/scopes";
import { scopeList, type TokenScope } from "@/lib/delegation/token-scopes";
import { publishTokenFromRequest } from "@/lib/publish-token";
import { resolveSession } from "@/lib/session";
import { InsufficientScopeError, RoleRequiredError } from "@/lib/sign-in/errors";
import type { Session } from "@/lib/types";

/**
 * The extra powers of a personal token. A session never carries them, so every check that does not ask here refuses
 * a token as before. Ask only where a route is meant to accept the power, by its name. docs/API.md lists those routes.
 */
type Caller = Pick<Session, "id" | "userId">;
export const personalTokenId = (caller: Pick<Session, "id"> | null) => caller?.id.startsWith("pt:") ? caller.id.slice(3) : null;

export async function tokenHas(caller: Caller | null, scope: TokenScope): Promise<boolean> {
  const id = personalTokenId(caller), token = id === null ? null : await getPublishToken(id);
  return !!token && token.userId === caller!.userId && scopeList(token.scopes).includes(scope);
}

/** The scope opens the door, and the person's role decides, each time anew. */
export async function requirePower<T>(caller: Caller, scope: TokenScope, role: () => Promise<T>): Promise<NonNullable<T>> {
  if (!await tokenHas(caller, scope)) {
    throw new InsufficientScopeError(scope, [], `This token was not given the power "${scope}". Ask for a new token with it at POST /api/v1/device/start.`);
  }
  const held = await role();
  if (!held) throw new RoleRequiredError(scope);
  return held;
}

/** Whoever sent a personal token that has this power. Null if the request carries no valid one, so that the caller's own rule decides. */
export async function powerSession(request: Request, scope: TokenScope): Promise<Session | null> {
  const session = publishTokenFromRequest(request) ? await resolveSession(request) : null;
  return session && requirePower(session, scope, async () => session);
}

/** An app that may only read a person's artifacts has no reason to look up their colleagues. One that shares them has. */
export function requirePeopleScope(session: Pick<Session, "scopes"> | null) {
  if (session?.scopes && !session.scopes.includes(SCOPE_WRITE)) throw new InsufficientScopeError(SCOPE_WRITE, session.scopes);
}

/** Who made a change, for the log. */
export interface Auditor {
  userId: string | null;
  tokenId?: string | null;
  /** The sign-in or token itself, where the change may also need a right that only some credentials have. */
  credential?: { id: string; userId: string } | null;
}
export const auditor = (session: Caller | null): Auditor => ({ userId: session?.userId ?? null, tokenId: personalTokenId(session), credential: session && { id: session.id, userId: session.userId } });
