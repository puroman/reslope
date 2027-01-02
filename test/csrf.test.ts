import { beforeEach, describe, expect, it } from "vitest";
import { CSRF_FIELD, CSRF_HEADER, CSRF_REQUIRED } from "@reslope/contracts/csrf";
import { rbacQuery } from "@/lib/db";
import { withoutCookies } from "@/lib/csrf";
import { routes } from "../apps/api/src/http/listener";
import { browserAccounts, member, mountAt, origin, signIn } from "./fixtures/browser-account";

const app = () => routes("", new AbortController().signal);
const write = /^(?:POST|PUT|PATCH|DELETE)$/;
type Init = RequestInit & { headers: Record<string, string> };
const call = (path: string, init: Init) => Promise.resolve(app().fetch(new Request(origin + path, init)));
const code = async (response: Response) => (await response.clone().json().catch(() => null))?.code;

describe("writes signed with a cookie", () => {
  browserAccounts({ oidc: true });
  beforeEach(() => mountAt(""));
  const session = async () => ({ cookie: (await signIn((await member()).id)).credential, origin });
  const token = async (headers: Record<string, string>) =>
    (await (await call("/api/v1/auth/csrf", { headers: { cookie: headers.cookie, "sec-fetch-site": "same-origin" } })).json()).token as string;

  it("refuses every write route without the token, and lists the few that never read a cookie", async () => {
    const headers = await session(), open: string[] = [], seen = new Set<string>();
    for (const { method, path } of app().routes) {
      const route = `${method} ${path}`;
      if (!write.test(method) || path.includes("*") || seen.has(route)) continue;
      seen.add(route);
      if (withoutCookies.includes(route)) { open.push(route); continue; }
      const response = await call(path.replace(/:\w+(?:\{[^}]+\})?/g, "x"), { method, headers });
      expect([route, response.status, await code(response)]).toEqual([route, 403, CSRF_REQUIRED]);
    }
    expect(seen.size).toBeGreaterThan(90);
    expect(withoutCookies.filter(route => !open.includes(route))).toEqual([]);
  });

  it("needs the exact origin and this session's token together", async () => {
    const headers = await session(), good = await token(headers), other = await token(await session());
    const rename = (extra: Record<string, string>) => call("/api/v1/me/pins", { method: "POST", body: "{}", headers: { ...headers, "content-type": "application/json", ...extra } });
    expect(await code(await rename({ [CSRF_HEADER]: good }))).not.toBe(CSRF_REQUIRED);
    for (const wrong of [other, good.slice(1), ""]) expect(await code(await rename({ [CSRF_HEADER]: wrong }))).toBe(CSRF_REQUIRED);
    for (const from of ["https://sibling.example", "https://site.desk.example", "null"]) {
      expect(await code(await rename({ [CSRF_HEADER]: good, origin: from }))).toBe("cross_site");
    }
  });

  it("takes the token from a form and explains a stale page in words", async () => {
    const headers = await session(), good = await token(headers);
    const decide = (fields: Record<string, string>) => {
      const body = new URLSearchParams({ request: "missing", decision: "deny", ...fields }).toString();
      return call("/oauth/decision", { method: "POST", body, headers: { ...headers, accept: "text/html", "content-type": "application/x-www-form-urlencoded", "content-length": String(body.length) } });
    };
    expect(await (await decide({})).text()).toContain("Nothing was changed");
    expect(await (await decide({ [CSRF_FIELD]: good })).text()).not.toContain("Reload the page");
  });

  it("gives the token to this origin only and keeps it nowhere", async () => {
    const { cookie } = await session();
    const same = await call("/api/v1/auth/csrf", { headers: { cookie } });
    expect(same.headers.get("cache-control")).toBe("private, no-store");
    expect(same.headers.get("access-control-allow-origin")).toBeNull();
    for (const headers of [{ cookie, "sec-fetch-site": "same-site" }, { cookie, origin: "https://sibling.example" }] as Record<string, string>[]) {
      expect((await call("/api/v1/auth/csrf", { headers })).status).toBe(403);
    }
    expect(await (await call("/api/v1/auth/csrf", { headers: {} })).json()).toEqual({ token: null });
    const account = await (await call("/api/v1/auth/me", { headers: { cookie } })).json();
    expect(account.csrfToken).toBe((await same.json()).token);
  });

  it("never takes an unprotected session cookie over HTTPS", async () => {
    const { cookie } = await session();
    const planted = cookie.replace("__Host-", "");
    expect((await (await call("/api/v1/auth/me", { headers: { cookie: planted } })).json()).user).toBeNull();
  });

  it("lets the command line work without an account, and no page of a browser", async () => {
    const write = (headers: Record<string, string>) => call("/api/v1/artifacts/missing/fork", { method: "POST", body: "{}", headers: { "content-type": "application/json", cookie: "__Host-reslope_anon=somebody", origin, ...headers } });
    expect(await code(await write({ "sec-fetch-mode": "cors" }))).not.toBe(CSRF_REQUIRED);
    expect(await code(await write({ "sec-fetch-site": "same-origin" }))).toBe(CSRF_REQUIRED);
    expect(await code(await write({ origin: "https://sibling.example" }))).toBe("cross_site");
    const { cookie } = await session();
    for (const more of [cookie, "__Host-reslope_like=somebody"]) expect(await code(await write({ cookie: "__Host-reslope_anon=somebody; " + more }))).toBe(CSRF_REQUIRED);
  });

  it("leaves bearer tokens and released apps as they were", async () => {
    const headers = await session();
    expect(await code(await call("/api/v1/me/pins", { method: "POST", body: "{}", headers: { ...headers, authorization: "Bearer ahp_not-a-token" } }))).not.toBe(CSRF_REQUIRED);
    // Only the app opens a session that is bound to its OAuth grant.
    await rbacQuery("UPDATE sessions SET grant_id='app'");
    await rbacQuery(`INSERT INTO oauth_tokens (id,kind,grant_id,user_id,client_id,client_name,scope,resource,grant_created_at,created_at,expires_at,absolute_expires_at)
      SELECT 'app-token','refresh','app',user_id,'reslope-app','Reslope','session','x',created_at,created_at,expires_at,absolute_expires_at FROM sessions LIMIT 1`);
    const response = await call("/api/v1/me/pins", { method: "POST", body: "{}", headers });
    expect(["cross_site", CSRF_REQUIRED]).not.toContain(await code(response));
    // The app has renewed the session while the page was open.
    expect(await code(await call("/api/v1/me/pins", { method: "POST", body: "{}", headers: { ...headers, [CSRF_HEADER]: "of-an-earlier-session" } }))).not.toBe(CSRF_REQUIRED);
    expect(await code(await call("/api/v1/me/pins", { method: "POST", body: "{}", headers: { ...headers, origin: "https://sibling.example" } }))).toBe("cross_site");
  });
});
