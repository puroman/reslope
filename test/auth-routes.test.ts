import { describe, expect, it, vi } from "vitest";
import { GET as whoAmI } from "@/lib/application/identity";
import { logout } from "@/lib/application/identity/browser";
import { rbacQuery } from "@/lib/db";
import { getSession, touchSession, upsertUser } from "@/lib/db-accounts";
import { resolveSession } from "@/lib/session";
import { autoLoginAllowed } from "@/lib/session/preferences";
import { names, previousNames } from "@/lib/sign-in/cookies";
import { browserAccounts, configureProvider, current, identify, member, mountAt, origin, pair, previous, signIn, visit } from "./fixtures/browser-account";

browserAccounts();

function signOutRequest(cookie?: string) {
  const headers = new Headers({ origin });
  if (cookie !== undefined) headers.set("cookie", cookie);
  return new Request(origin + process.env.RESLOPE_BASE_PATH + "/api/v1/auth/logout", { method: "POST", headers });
}

function proxied(cookie: string) {
  return new Request("http://gateway.example" + process.env.RESLOPE_BASE_PATH + "/api/v1/auth/logout", {
    method: "POST", headers: { "x-forwarded-proto": "https", origin, cookie },
  });
}

describe("Account reads", () => {
  it.each(["visitor", "member"])("keeps the %s response private", async viewer => {
    const id = viewer === "member" ? (await member()).id : null;
    const response = await whoAmI(visit(id ? (await signIn(id)).credential : ""));
    expect(response.headers.get("vary")).toBe("Cookie, Authorization");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect((await response.json()).user?.id ?? null).toBe(id);
  });

  it("limits a profile with a picture to public account fields", async () => {
    const avatarUrl = "https://lh3.googleusercontent.com/a/sample=s64-c";
    const { id } = await upsertUser({
      authProvider: "oidc", providerSubject: "portrait", displayName: "Robin", avatarUrl,
    });
    const response = await whoAmI(visit((await signIn(id)).credential));
    expect((await response.json()).user).toEqual({ displayName: "Robin", email: null, avatarUrl, id });
  });

  it.each(["signed out", "expired"])("leaves the cookie jar alone for a %s session", async reason => {
    const { id } = await member();
    const older = await signIn(id);
    const stale = await signIn(id);
    const pending = visit(reason === "expired" ? older.legacy + "; " + stale.credential : stale.credential);
    if (reason === "expired") await touchSession(stale.id, Date.now() - 1, Date.now());
    else {
      pending.headers.set("origin", origin);
      expect((await logout(signOutRequest(stale.credential))).status).toBe(200);
    }
    const next = await signIn(id);
    const response = await whoAmI(pending);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect((await response.json()).user).toBeNull();
    expect((await identify(next.credential))?.id).toBe(next.id);
  });
});

it("clears secure cookies and revokes the proxied login", async () => {
  mountAt("");
  const callback = new Request("http://gateway.example/api/auth/callback", { headers: { "x-forwarded-proto": "https", origin } });
  const device = await signIn((await member()).id, "session", callback);
  const request = proxied(device.credential);
  expect((await resolveSession(request))?.id).toBe(device.id);
  const result = await logout(request);
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ ok: true });
  expect(result.headers.getSetCookie()).toContainEqual(expect.stringMatching(/^__Host-reslope_auth_change=; Path=\/; .*Max-Age=0; Secure/));
  expect(result.headers.getSetCookie()).toContain("__Host-reslope_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure");
  expect(await resolveSession(request)).toBeNull();
});

it("keeps the session when a sandbox tries to sign out", async () => {
  const login = await signIn((await member()).id);
  const request = new Request(origin + "/api/v1/auth/logout", { method: "POST", headers: { cookie: login.credential, origin: "null" } });
  const result = await logout(request);
  expect(result.status).toBe(401);
  expect(result.headers.getSetCookie()).toEqual([]);
  expect((await identify(login.credential))?.id).toBe(login.id);
});

it("opts this browser out for 400 days without contacting the provider", async () => {
  configureProvider(true);
  mountAt("/work");
  const network = vi.fn();
  vi.stubGlobal("fetch", network);
  async function preference(cookie?: string, authorization?: string) {
    const request = new Request(origin + "/work/api/v1/auth/me", { headers: { ...(authorization && { authorization }) } });
    if (cookie !== undefined) request.headers.set("cookie", cookie);
    return (await (await whoAmI(request)).json()).autoLogin;
  }
  expect(await preference()).toBe(true);
  expect(await preference(undefined, "Bearer unknown")).not.toBe(true);
  expect(await preference(undefined, "Basic " + btoa("office:door"))).toBe(true);
  const response = await logout(signOutRequest());
  const optOut = response.headers.getSetCookie().find(line => line.startsWith(current.optOut + "="))!;
  expect(optOut).toContain("Path=/; HttpOnly; SameSite=Lax; Max-Age=34560000; Secure");
  expect(await preference(pair(optOut))).toBe(false);
  expect(network).not.toHaveBeenCalled();
});

it("still recognises cookies that browsers already hold over HTTPS", () => {
  expect(current).toEqual({
    session: "__Host-reslope_session", automatic: "__Host-reslope_sso_session",
    anonymous: "__Host-reslope_anon", like: "__Host-reslope_like",
    optOut: "__Host-reslope_sso_opt_out", retry: "__Host-reslope_sso_retry", flow: "__Host-oidc_flow",
  });
  expect(previous).toEqual({
    session: "__Host-ah_session", automatic: "__Host-ah_sso_session",
    anonymous: "__Host-ah_anon", like: "__Host-ah_like",
    optOut: "__Host-artifact_sso_opt_out", retry: "__Host-artifact_sso_retry",
  });
});

describe.each(["retry", "optOut"] as const)("Remembered %s", key => {
  const old = previous[key] + "=1";
  it("suppresses unattended login", () => expect(autoLoginAllowed(visit(old))).toBe(false));
  it("obeys an explicit reset", () => expect(autoLoginAllowed(visit(old + "; " + current[key] + "="))).toBe(true));
  it("ignores HTTP preferences on HTTPS", () => {
    const fields = [previousNames(false), names(false)].map(keys => keys[key] + "=1");
    expect(autoLoginAllowed(visit(fields.join("; ")))).toBe(true);
  });
});

it("ends every TLS credential even when the cookie names repeat", async () => {
  mountAt("");
  const fields: string[] = [];
  for (const field of ["legacy", "credential"] as const) {
    for (const kind of ["session", "automatic"] as const) {
      const { id } = await member();
      for (let copy = 0; copy < 2; copy++) {
        const device = await signIn(id, kind, proxied(""));
        expect((await resolveSession(proxied(device[field])))?.id).toBe(device.id);
        fields.push(device[field]);
      }
    }
  }
  const spared = await signIn((await member()).id, "session", proxied(""));
  const ambiguous = proxied([...fields, spared.credential.replace("__Host-", "")].join("; "));
  expect(await resolveSession(ambiguous)).toBeNull();
  const result = await logout(ambiguous);
  expect(result.status).toBe(200);
  for (const field of fields) {
    expect(await resolveSession(proxied(field))).toBeNull();
    expect(result.headers.getSetCookie()).toContain(field.split("=")[0] + "=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure");
  }
  expect((await resolveSession(proxied(spared.credential)))?.id).toBe(spared.id);
});

async function rejectRevocation(id: string) {
  const pg = process.env.RESLOPE_DB_DRIVER === "postgres";
  const trigger = "CREATE TRIGGER keep_session BEFORE UPDATE OF revoked_at ON sessions ";
  if (pg) {
    await rbacQuery("CREATE FUNCTION keep_session() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'write refused'; END $$");
    await rbacQuery(trigger + "FOR EACH ROW WHEN (NEW.id = '" + id + "') EXECUTE FUNCTION keep_session()");
  } else {
    await rbacQuery(trigger + "WHEN NEW.id = '" + id + "' BEGIN SELECT RAISE(ABORT, 'write refused'); END");
  }
  return async () => {
    await rbacQuery("DROP TRIGGER keep_session" + (pg ? " ON sessions" : ""));
    if (pg) await rbacQuery("DROP FUNCTION keep_session()");
  };
}

it("rolls back a partial logout and allows a clean retry on the same browser", async () => {
  const { id } = await member();
  const first = await signIn(id), second = await signIn(id, "automatic"), elsewhere = await signIn(id);
  const both = signOutRequest(first.credential + "; " + second.credential);
  expect((await identify(second.credential))?.id).toBe(second.id);
  expect((await resolveSession(both))?.id).toBe(first.id);
  const restore = await rejectRevocation(second.id);
  vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const failure = await logout(both);
    expect(failure.status).toBe(500);
    expect(failure.headers.getSetCookie()).toEqual([]);
    for (const login of [first, second]) expect((await getSession(login.id))?.revokedAt).toBeNull();
    expect((await resolveSession(both))?.userId).toBe(id);
  } finally {
    await restore();
  }
  expect((await logout(both)).status).toBe(200);
  expect(await resolveSession(both)).toBeNull();
  for (const login of [first, second]) expect(await identify(login.credential)).toBeNull();
  expect((await identify(elsewhere.credential))?.userId).toBe(id);
});

it("lets a visitor suppress automatic login without a cookie or a configured public address", async () => {
  configureProvider(true);
  const response = await logout(signOutRequest());
  expect(response.status).toBe(200);
  expect(response.headers.get("set-cookie")).toContain(current.optOut + "=1");
});
