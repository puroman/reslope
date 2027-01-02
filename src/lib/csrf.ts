// Protects every write that a browser signs with a cookie. Both checks must pass: the exact origin and the token.
import { createHmac } from "node:crypto";
import { CSRF_FIELD, CSRF_HEADER, CSRF_REQUIRED } from "@reslope/contracts/csrf";
import { privateJson } from "@/lib/api-http";
import { appPath } from "@/lib/app-path";
import { isAdmin } from "@/lib/auth";
import { safeEqual, sha256hex } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import { requestCookies } from "@/lib/http";
import { previewSecret } from "@/lib/preview-secret";
import { presentsKnownToken } from "@/lib/publish-token";
import { isSameOrigin } from "@/lib/session";
import { standaloneErrorPage } from "@/lib/standalone-page";

const FORM_BYTES = 16_384;
const safe = /^(?:GET|HEAD|OPTIONS)$/;

/** Writes that never read a cookie: each proves itself with a token, a ticket or a signed assertion. */
export const withoutCookies: readonly string[] = [
  "POST /api/auth/backchannel-logout", "POST /api/v1/auth/app-session",
  "POST /api/v1/device/start", "POST /api/v1/device/poll", "PUT /api/v1/uploads/:versionId/handoff",
  "POST /oauth/register", "POST /oauth/revoke", "POST /oauth/token", "POST /oauth/userinfo", "POST /mcp", "DELETE /mcp",
];
const exempt = withoutCookies.map(route => {
  const [method, path] = route.split(" ");
  return { method, path: new RegExp("^" + path.replace(/:\w+/g, "[^/]+") + "$") };
});

/** The cookie that a write would act with. A visitor without an account can own artifacts and likes, so those count as well. */
function credential(request: Request) {
  const cookies = requestCookies(request);
  const values = [cookies.explicit, cookies.automatic, cookies.lookup("anonymous").value, cookies.lookup("like").value];
  const at = values.findIndex(Boolean);
  // A malformed or repeated session cookie signs nobody in, but it must not open a way around the check.
  return at < 0 ? cookies.hasSession ? "unreadable" : null : `${at}:${values[at]}`;
}

/** Derived from the session that exists, so nobody signs in again and nothing is stored. Null for a visitor without a cookie. */
export async function csrfToken(request: Request): Promise<string | null> {
  const value = credential(request);
  if (!value) return null;
  const key = createHmac("sha256", (await previewSecret()).secret).update("csrf-key-v1").digest();
  return createHmac("sha256", key).update(value).digest("base64url");
}

/**
 * The command line works without an account by this cookie alone, and no release of it knows the token. A browser says where a request comes
 * from, and a program does not. The exact origin is still required, so a page elsewhere cannot use this in a browser that does not say so.
 */
function anonymousProgram(request: Request) {
  const cookies = requestCookies(request);
  return !cookies.hasSession && !cookies.lookup("like").value && !request.headers.has("sec-fetch-site");
}

/** `GET /api/v1/auth/csrf`. No other origin may read it, and nothing keeps it. */
export async function GET(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if ((request.headers.has("origin") && !isSameOrigin(request)) || (site && site !== "same-origin" && site !== "none")) {
    return privateJson({ error: "Cross-site request rejected", code: "cross_site" }, 403);
  }
  const response = privateJson({ token: await csrfToken(request) });
  response.headers.set("cache-control", "private, no-store");
  response.headers.set("vary", "Cookie, Origin, Sec-Fetch-Site");
  return response;
}

async function presented(request: Request) {
  const header = request.headers.get(CSRF_HEADER);
  if (header !== null) return header;
  const size = Number(request.headers.get("content-length") ?? NaN);
  if (!/^application\/x-www-form-urlencoded\b/i.test(request.headers.get("content-type") ?? "") || !(size <= FORM_BYTES)) return "";
  return new URLSearchParams(await request.clone().text()).get(CSRF_FIELD) ?? "";
}

/**
 * Desktop and phone apps released before the token. Their session was opened with the app's own OAuth token and lives in the app alone, so no
 * browser can be made to send its cookie. The exact origin is still required of them. A session that has ended counts too: the handler then
 * answers 401, which tells the app to open the next one.
 */
async function releasedApp(request: Request) {
  const { explicit } = requestCookies(request);
  return !!explicit && (await rbacQuery("SELECT id FROM sessions WHERE id=$1 AND grant_id IS NOT NULL", [sha256hex(explicit)])).length > 0;
}

/** The answer to a write that may not go on, or null. Runs before any handler, so a refused write has changed nothing. */
export async function refuseForgedWrite(request: Request, path: string): Promise<Response | null> {
  const { method } = request;
  if (safe.test(method) || exempt.some(route => route.method === method && route.path.test(path))) return null;
  // With a token of its own a request never falls back to a cookie.
  if (presentsKnownToken(request) || isAdmin(request)) return null;
  const expected = await csrfToken(request);
  if (!expected) return null;
  if (!isSameOrigin(request)) return privateJson({ error: "The request must come from this site", code: "cross_site" }, 401);
  const token = await presented(request);
  if (token && safeEqual(token, expected)) return null;
  // Also with the token of an earlier session: an app renews its session while a page is open.
  if (anonymousProgram(request) || await releasedApp(request)) return null;
  if (request.headers.get("accept")?.includes("text/html")) {
    const title = "Reload the page and try again";
    return new Response(standaloneErrorPage({ heading: title, title, message: "This page was open for too long. Nothing was changed.", actions: [{ href: appPath("/"), label: "Home" }] }),
      { status: 403, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store" } });
  }
  return privateJson({ error: "Reload the page and try again. Nothing was changed.", code: CSRF_REQUIRED }, 403);
}
