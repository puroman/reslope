import { isAdmin } from "@/lib/auth";
import { secret } from "@/lib/crypto";
import { isSecureRequest, requestCookies } from "@/lib/http";
import { cookie, day } from "@/lib/sign-in/cookies";

export function anonIdFromRequest(request: Request) {
  return isAdmin(request) ? null : requestCookies(request).lookup("anonymous").value;
}

export function ensureAnonId(request: Request) {
  if (isAdmin(request)) return { anonId: null, cookie: null };
  const { current, lookup } = requestCookies(request);
  const { value, legacy } = lookup("anonymous");
  const anonId = value || "anon_" + secret(24);
  return { anonId, cookie: value && !legacy ? null : cookie(isSecureRequest(request), current.anonymous, anonId, 180 * day) };
}
