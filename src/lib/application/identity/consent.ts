import { errorResponse, privateJson } from "@/lib/api-http";
import { appPath } from "@/lib/app-path";
import { clients, noteClientUse, secrets } from "@/lib/client-directory";
import { config } from "@/lib/config";
import * as accounts from "@/lib/db-accounts";
import { consent } from "@/lib/delegation/consent";
import { requestBase } from "@/lib/public-base";
import { isTokenSession } from "@/lib/publish-token";
import { checkRateLimit, RateLimitError, withRetryAfter } from "@/lib/ratelimit";
import { resolveSession } from "@/lib/session";
import { outsidersMaySignIn } from "@/lib/sign-in-policy";
import { standaloneErrorPage } from "@/lib/standalone-page";
import type { Session } from "@/lib/types";
import { browserAccount, smallBody } from "./boundary";

const flow = consent({ ...accounts, ...clients, ...secrets, noteClientUse, now: () => Date.now() });
export function prepareAuthorization(query: URLSearchParams, session: Session | null, issuer: string) {
  if (!config.oidcEnabled) return { kind: "invalid" as const, title: "Sign-in is not configured", message: "Configure OIDC before connecting applications." };
  return flow.begin(query, issuer, session?.userId ?? null, !!session && isTokenSession(session));
}

export async function authorize(request: Request) {
  try {
    const session = await resolveSession(request);
    if (!config.publicUrl) return privateJson({ kind: "invalid", title: "Sign-in is not configured", message: "Set RESLOPE_PUBLIC_URL to the public address." });
    checkRateLimit(request);
    if (session) checkRateLimit(request, undefined, "oauth-consent:" + session.userId);
    const params = new URL(request.url).searchParams;
    const page = await prepareAuthorization(params, session, requestBase(request));
    if (page.kind === "login") return privateJson({ ...page, guestSignInEnabled: outsidersMaySignIn(), returnTo: "/oauth/authorize?" + params });
    if (page.kind !== "consent" || !session) return privateJson(page);
    const user = await accounts.getUser(session.userId);
    return privateJson({ ...page, accountLabel: user?.displayName || user?.email || null, accountEmail: user?.email ?? null });
  } catch (error) {
    if (error instanceof RateLimitError) return privateJson({ kind: "invalid", title: "Too many requests", message: "Wait a minute before trying again." });
    const failure = errorResponse(error);
    failure.headers.set("cache-control", "private, no-store");
    return failure;
  }
}

export const postOnly = () => new Response(null, { status: 405, headers: { allow: "POST" } });
export async function decide(request: Request) {
  const headers = { "cache-control": "no-store" };
  try {
    checkRateLimit(request);
    const user = await browserAccount(request);
    const form = await new Response(await smallBody(request), { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData();
    const result = await flow.answer(String(form.get("request") ?? ""), user, requestBase(request), form.get("decision") === "allow");
    const response = new Response(null, { status: 303, headers: { ...headers, location: result.location } });
    // Only the registered phone callback after consent. This host-only flag is never a credential.
    if (result.location.startsWith("dev.reslope.app:/signed-in?") && new URL(result.location).searchParams.has("code")) {
      response.headers.set("Set-Cookie", `reslope_app=1; Path=${appPath("/")}; Max-Age=31536000; HttpOnly; SameSite=Lax; Secure`);
    }
    return response;
  } catch (error) {
    const status = error instanceof Error && "statusCode" in error && typeof error.statusCode === "number" ? error.statusCode : 500;
    if (status >= 500) console.error("[oauth-consent]", error);
    const title = "Could not finish authorization";
    const message = status >= 500 ? "Reopen the request from the application." : (error as Error).message;
    const page = standaloneErrorPage({ heading: title, title, message, actions: [{ href: appPath("/"), label: "Home" }] });
    return withRetryAfter(new Response(page, { status, headers: { ...headers, "content-type": "text/html; charset=utf-8" } }), error);
  }
}
