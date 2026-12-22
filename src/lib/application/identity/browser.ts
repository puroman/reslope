import { errorResponse, json } from "@/lib/api-http";
import { localPath, appPath } from "@/lib/app-path";
import { AuthError } from "@/lib/auth";
import { authChangeCookiePath, AUTH_CHANGE_COOKIE } from "@/lib/auth-change";
import { beginLogin } from "@/lib/oidc";
import { handleOidcCallback, oidcFailureResponse, redirect } from "@/lib/oidc-callback";
import { requestBase } from "@/lib/public-base";
import { checkRateLimit } from "@/lib/ratelimit";
import { clearSessionCookies, endSession, isSameOrigin, resolveSession } from "@/lib/session";
import * as preferences from "@/lib/session/preferences";
import { loginMode } from "@/lib/sign-in/cookies";
import { OidcError, safeReturnTo } from "@/lib/sign-in/flows";

export async function startBrowserLogin(request: Request) {
  const query = new URL(request.url).searchParams;
  const enabled = (key: string) => query.get(key) === "1";
  const silent = enabled("silent");
  if (silent && enabled("switch_account")) return errorResponse(new OidcError("Choose an account in interactive mode"));
  const path = appPath(safeReturnTo(localPath(query.get("return_to") || "/")));
  const back = () => redirect(new URL(path, new URL(requestBase(request)).origin).href);
  let response: Response;
  try {
    checkRateLimit(request);
    if (!silent) await preferences.cancelPendingSilentLogins(request);
    if (silent && (!preferences.autoLoginAllowed(request) || await resolveSession(request))) response = back();
    else {
      const switchAccount = enabled("switch_account") || (!silent && preferences.autoLoginOptedOut(request));
      const flow = await beginLogin(request, path, silent, switchAccount, enabled("guest"));
      response = redirect(flow.url, flow.cookie);
    }
  } catch (error) {
    response = silent ? back() : errorResponse(error);
    response.headers.set("cache-control", "private, no-store");
  }
  for (const line of preferences.autoLoginRetryCookies(request, !silent)) response.headers.append("set-cookie", line);
  return response;
}

export async function finishBrowserLogin(request: Request) {
  try { return await handleOidcCallback(request); }
  catch (error) {
    const state = new URL(request.url).searchParams.get("state") || "";
    return oidcFailureResponse(error, loginMode(state) === "switch");
  }
}

export async function logout(request: Request) {
  try {
    if (!isSameOrigin(request)) throw new AuthError("Sign out on this site");
    await preferences.cancelPendingSilentLogins(request);
    await endSession(request);
    const response = json({ ok: true }, 200);
    const reset = AUTH_CHANGE_COOKIE + "=; Path=" + authChangeCookiePath() + "; Max-Age=0";
    for (const value of [reset, ...clearSessionCookies(request), ...preferences.autoLoginOptOutCookies(request)]) {
      response.headers.append("set-cookie", value);
    }
    return response;
  } catch (error) { return errorResponse(error); }
}
