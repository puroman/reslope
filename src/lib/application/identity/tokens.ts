import { errorResponse, json, readBodyWithinUploadLimit } from "@/lib/api-http";
import { assertPresentedBearerAlive, AuthError, EditForbiddenError, InsufficientScopeError } from "@/lib/auth";
import * as accounts from "@/lib/db-accounts";
import { scopeList } from "@/lib/delegation/token-scopes";
import { createPublishTokenSecret, personalTokenIdOf } from "@/lib/publish-token";
import { checkRateLimit } from "@/lib/ratelimit";
import { resolveSession } from "@/lib/session";
import { personalTokens } from "@/lib/sign-in/accounts";
import { tokenAccess } from "@/lib/sign-in/credentials";
import { browserAccount, changeSignIn, endSignIn, signInsSession } from "./boundary";

const create = personalTokens(accounts, createPublishTokenSecret, personalTokenIdOf, () => Date.now());

export async function GET(request: Request) {
  try {
    const rows = await accounts.listPublishTokens((await signInsSession(request)).userId);
    const tokens = rows.map(({ name, createdAt, lastUsedAt, id, scopes, expiresAt }) =>
      ({ id, name, createdAt, lastUsedAt, access: tokenAccess(scopes), scopes: scopeList(scopes), expiresAt }));
    return json({ tokens });
  } catch (error) { return errorResponse(error); }
}

export async function POST(request: Request) {
  try {
    checkRateLimit(request);
    const owner = await browserAccount(request, true);
    const input = await readBodyWithinUploadLimit(request, 4096);
    const { name, access } = await input.json() ?? {};
    const result = await create(owner, name, access);
    if (result.error) return json(result, 400);
    const reply = json(result, 201);
    reply.headers.set("cache-control", "no-store");
    return reply;
  } catch (error) { return errorResponse(error); }
}

export async function DELETE(request: Request, route: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await route.params;
    const removed = await endSignIn(request, "token.end", id, owner => accounts.revokePublishToken(id, owner));
    return removed ? json({ ok: true }) : json({ error: "No active token with this id" }, 404);
  } catch (error) { return errorResponse(error); }
}

const appToken = () => new EditForbiddenError("This is an app's token. End it with POST /oauth/revoke");

/** Ends the personal token that the request carries. It can name no other one. */
export async function endCurrent(request: Request) {
  try {
    const session = await resolveSession(request, { readOnly: true }).catch(error => {
      throw error instanceof InsufficientScopeError ? appToken() : error; // An app gets this advice whatever it may do.
    });
    await assertPresentedBearerAlive(request, session);
    if (!session) throw new AuthError("Send the personal token that should end");
    if (session.id.startsWith("oat:")) throw appToken();
    if (!session.id.startsWith("pt:")) throw new EditForbiddenError("This is a browser session. End it with POST /api/v1/auth/logout");
    const id = session.id.slice(3);
    await changeSignIn(session, "token.end", id, owner => accounts.revokePublishToken(id, owner));
    return json({ ok: true });
  } catch (error) { return errorResponse(error); }
}
