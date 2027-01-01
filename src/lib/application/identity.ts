import { resolveAdmin, tokenAdmin } from "../admin";
import { errorResponse, json } from "../api-http";
import { assertPresentedBearerAlive, isAdmin } from "../auth";
import { config, dataLimits, limits } from "../config";
import { sha256hex } from "../crypto";
import { csrfToken } from "../csrf";
import { getPublishToken, getUser } from "../db-accounts";
import { scopeList } from "../delegation/token-scopes";
import { tokenAccess } from "../sign-in/credentials";
import { presentsToken } from "../publish-token";
import { resolveSession } from "../session";
import { autoLoginAllowed } from "../session/preferences";

function uploadCapabilities() {
  const { archiveMaxBytes, maxBytes, maxFileBytes, maxFiles } = limits;
  return { archiveChunks: 1, shellUploads: 1, archiveChunkBytes: 4 * 1024 * 1024, packageUploads: 1,
    packagePaths: 1, asyncPackages: 1, archiveMaxBytes, maxBytes, maxFileBytes, maxFiles };
}

async function profile(request: Request, powers: boolean) {
  const session = await resolveSession(request);
  await assertPresentedBearerAlive(request, session);
  const oidcEnabled = config.oidcEnabled, operator = isAdmin(request);
  const features = { oidcEnabled, ...(config.localMode && { localOwner: true }), operator, uploadLimits: uploadCapabilities(), dataLimits };
  const account = session && await getUser(session.userId);
  if (!account) {
    if (session) return { user: null, ...features };
    const autoLogin = oidcEnabled && !operator && !presentsToken(request) && autoLoginAllowed(request);
    return { user: null, ...features, autoLogin };
  }
  const { id, email, displayName, avatarUrl } = account;
  const user = { id, email, displayName, avatarUrl, ...(session?.guest && { guest: true }) };
  const token = session?.id.startsWith("pt:") && await getPublishToken(session.id.slice(3));
  const feed = new URL(request.url).searchParams.get("controls") === "feed";
  return { user, ...(token && { token: { id: token.id, name: token.name, access: tokenAccess(token.scopes), scopes: scopeList(token.scopes), expiresAt: token.expiresAt } }),
    ...features, ...(feed && { identityDigest: sha256hex(id) }), isAdmin: !!(await resolveAdmin(request, session) || powers && await tokenAdmin(session)) };
}

const answer = (powers: boolean) => async (request: Request) => {
  const reply = await profile(request, powers).then(async answer => json({ ...answer, csrfToken: await csrfToken(request) })).catch(errorResponse);
  reply.headers.set("cache-control", "private, no-store");
  reply.headers.set("vary", "Cookie, Authorization");
  return reply;
};
export const GET = answer(true);
/** For the tools of an agent, where a token has no extra power. */
export const forTools = answer(false);
