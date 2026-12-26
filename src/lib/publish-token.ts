import { randomBytes } from "node:crypto";
import { secret } from "@/lib/crypto";
import { accessPrefix, bearer, personalPrefix, userCode } from "@/lib/sign-in/credentials";

export { sha256hex as hashTokenSecret } from "@/lib/crypto";
export { accessPrefix as OAUTH_ACCESS_TOKEN_PREFIX, deviceLifetime as DEVICE_GRANT_TTL_MS,
  pollSeconds as DEVICE_POLL_INTERVAL_S, tokenSession as isTokenSession } from "@/lib/sign-in/credentials";

export const createDeviceCode = () => secret(24);
export const createPublishTokenSecret = () => personalPrefix + secret(24);
export const createUserCode = () => userCode(randomBytes(8));
/** Whether a program sends a token of any kind, also one that does not work. A browser sends the password of a proxy in front of the server in the same header, and that names nobody here. */
export const presentsToken = (request: Request) => /^bearer\b/i.test(request.headers.get("authorization") ?? "");
export const publishTokenFromRequest = (request: Request) => bearer(request.headers.get("authorization"), personalPrefix);
export const oauthAccessTokenFromRequest = (request: Request) => bearer(request.headers.get("authorization"), accessPrefix);
