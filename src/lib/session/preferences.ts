import { appBasePath } from "@/lib/app-path";
import { safeEqual, sha256hex } from "@/lib/crypto";
import { consumeOidcFlow } from "@/lib/db-accounts";
import { readCookie, isSecureRequest, requestCookies } from "@/lib/http";
import { completion, cookie, day, names } from "@/lib/sign-in/cookies";

export const autoLoginOptedOut = (request: Request) => !!requestCookies(request).lookup("optOut").value;
export function autoLoginAllowed(request: Request) {
  const { lookup } = requestCookies(request);
  return !lookup("optOut").value && !lookup("retry").value;
}

function preference(key: "optOut" | "retry", seconds: number) {
  return (request: Request, clear = false) => {
    const secure = isSecureRequest(request), { current, old } = requestCookies(request);
    const path = secure ? "/" : appBasePath() || "/";
    return [cookie(secure, current[key], clear ? "" : "1", clear ? 0 : seconds, path),
      cookie(secure, old[key], "", 0, path)];
  };
}
export const autoLoginOptOutCookies = preference("optOut", 400 * day);
export const autoLoginRetryCookies = preference("retry", 60);

export async function cancelPendingSilentLogins(request: Request) {
  const prefix = names(isSecureRequest(request)).flow + "_silent_";
  for (const pair of request.headers.get("cookie")?.split(";") ?? []) {
    const key = pair.trim().split("=", 1)[0];
    if (!key.startsWith(prefix)) continue;
    const value = readCookie(request, key);
    if (value && safeEqual(key.slice(prefix.length), sha256hex(value))) await consumeOidcFlow(completion(value), Date.now());
  }
}
