import { randomUUID } from "node:crypto";
import { appPath } from "@/lib/app-path";
import { AUTH_CHANGE_COOKIE, authChangeCookiePath } from "@/lib/auth-change";
import { config } from "@/lib/config";
import { rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { isGuestIdentity } from "@/lib/email-domain";
import { syncGuestMarker } from "@/lib/guest-markers";
import { completeLogin, clearFlowCookie, type OidcClaims } from "@/lib/oidc";
import { captureEvent, identifyUser } from "@/lib/product-analytics";
import { requestBase } from "@/lib/public-base";
import { endSession, clearSessionCookies, resolveSession, mintSession } from "@/lib/session";
import { cancelPendingSilentLogins, autoLoginRetryCookies, autoLoginOptOutCookies } from "@/lib/session/preferences";
import { outsidersMaySignIn } from "@/lib/sign-in-policy";
import { loginFailureTarget, OidcError, rememberLoginFailureTarget, SilentLoginFailure } from "@/lib/sign-in/flows";
import { standaloneErrorPage } from "@/lib/standalone-page";

export function redirect(location: string, ...cookies: string[]) {
  const response = new Response(null, { status: 302, headers: { location, "cache-control": "private, no-store" } });
  for (const line of cookies) response.headers.append("set-cookie", line);
  return response;
}

function destination(request: Request, path: string) {
  return new URL(new URL(requestBase(request)).origin + path);
}

function resume(request: Request, path: string) {
  return redirect(destination(request, path).href, clearFlowCookie(request, true), ...autoLoginRetryCookies(request));
}

async function signIn(request: Request, claims: OidcClaims) {
  const { subject, sid, silent, switchAccount, returnTo, ...profile } = claims;
  if (silent) {
    if (await resolveSession(request)) return resume(request, returnTo);
  } else await cancelPendingSilentLogins(request);

  const user = await upsertUser({ ...profile, providerSubject: subject, authProvider: "oidc", migrateVerifiedEmail: true });
  if (user.disabledAt) throw new OidcError("Account disabled. " + (user.disabledReason || "Contact an administrator."), 403);
  await syncGuestMarker(rbacQuery, user.id, isGuestIdentity(user, config.allowedEmailDomains));
  const { cookie } = await mintSession(request, user.id, {
    oidcSid: sid, automatic: silent, ip: request.headers.get("x-real-ip"), userAgent: request.headers.get("user-agent"),
  });
  identifyUser(user);
  captureEvent("user_signed_in", { request, userId: user.id,
    properties: { automatic: !!silent, method: "oidc", new_user: !!user.created } });

  const url = destination(request, returnTo);
  const expires = new Date(Date.now() + 120_000).toUTCString();
  const marker = `${AUTH_CHANGE_COOKIE}=${randomUUID()}; Path=${authChangeCookiePath()}; Expires=${expires}; Max-Age=120`;
  const cookies = [marker + (url.protocol === "https:" ? "; Secure" : "") + "; SameSite=lax", cookie, clearFlowCookie(request, silent)];
  if (!silent) {
    await endSession(request, switchAccount ? "all" : "automatic");
    url.searchParams.set("welcome", "0");
    cookies.push(...autoLoginOptOutCookies(request, true));
  }
  cookies.push(...clearSessionCookies(request, silent ? "silent" : "login"));
  return redirect(url.href, ...cookies);
}

export async function handleOidcCallback(request: Request) {
  const query = new URL(request.url).searchParams;
  let claims: OidcClaims | undefined;
  try {
    claims = await completeLogin(request, query.get("code") ?? "", query.get("state") ?? "");
    return await signIn(request, claims);
  } catch (error) {
    if (error instanceof SilentLoginFailure) return resume(request, error.returnTo);
    if (claims?.silent) return resume(request, claims.returnTo);
    if (claims) rememberLoginFailureTarget(error, claims.returnTo);
    throw error;
  }
}

export function oidcFailureResponse(error: unknown, switching = false) {
  const known = error instanceof OidcError;
  if (!known) console.error("[oidc-callback]", error);
  const login = appPath("/api/auth/login?return_to=" + encodeURIComponent(loginFailureTarget(error)));
  const actions = [{ href: login + (switching ? "&switch_account=1" : ""), label: "Retry sign-in", primary: true }];
  if (outsidersMaySignIn()) actions.push({ href: login + "&guest=1&switch_account=1", label: "Continue as guest", primary: false });
  actions.push({ href: appPath("/"), label: "Home", primary: false });
  const page = standaloneErrorPage({
    actions, title: "Sign-in error", heading: "Unable to sign in",
    message: known ? error.message : "We couldn’t finish signing you in. Please try again.",
  });
  return new Response(page, { status: known ? error.statusCode : 500, headers: { "content-type": "text/html; charset=utf-8" } });
}
