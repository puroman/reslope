import { randomBytes } from "node:crypto";
import { secret, sha256hex } from "@/lib/crypto";
import { accessPrefix, bearer, personalPrefix, readMark, userCode, type TokenAccess } from "@/lib/sign-in/credentials";

export { sha256hex as hashTokenSecret } from "@/lib/crypto";
export { accessPrefix as OAUTH_ACCESS_TOKEN_PREFIX, deviceLifetime as DEVICE_GRANT_TTL_MS,
  pollSeconds as DEVICE_POLL_INTERVAL_S, tokenSession as isTokenSession } from "@/lib/sign-in/credentials";

export const createDeviceCode = () => secret(24);
export const createPublishTokenSecret = (access: TokenAccess = "full") => personalPrefix + (access === "read" ? readMark : "") + secret(24);
/**
 * The id under which a personal token is kept. An older release does not know tokens that can only read, and does not
 * find one under this id: after a return to such a release it is refused, and not taken for one that may do everything.
 */
export const personalTokenIdOf = (value: string) => sha256hex((value.startsWith(personalPrefix + readMark) ? "read:" : "") + value);
export const createUserCode = () => userCode(randomBytes(8));
/** Whether a program sends a token of any kind, also one that does not work. A browser sends the password of a proxy in front of the server in the same header, and that names nobody here. */
export const presentsToken = (request: Request) => /^bearer\b/i.test(request.headers.get("authorization") ?? "");
/** One that this server can have issued. Only such a token takes the place of a cookie. */
export const presentsKnownToken = (request: Request) => /^Bearer\s+(?:ahp_|aho_|rsg_|rsm_)/.test(request.headers.get("authorization") ?? "");
export const publishTokenFromRequest = (request: Request) => bearer(request.headers.get("authorization"), personalPrefix);
export const oauthAccessTokenFromRequest = (request: Request) => bearer(request.headers.get("authorization"), accessPrefix);
