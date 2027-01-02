import { SignJWT, exportJWK, generateKeyPair } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { siteOperations } from "@reslope/contracts/site-operations";
import { bootstrapManager } from "@/lib/application/hosted-sites/management";
import { handlers } from "@/lib/application/hosted-sites/handlers";
import { rbacQuery, rbacTransaction } from "@/lib/db";
import { getSite } from "@/lib/db-sites";
import { bump, readState } from "@/lib/hosted-sites/publishing";
import { __setEmaFetchForTests } from "@/lib/oauth-ema";
import { account, artifact, audited, call, grant, manager, notices, onHost, sitesOff, sitesOn } from "./fixtures/sites-api";

beforeEach(() => sitesOn());
afterEach(async () => {
  __setEmaFetchForTests(null);
  await sitesOff();
});
const GRANTS = "/api/v1/me/agent-grants";

it("has a handler for every operation, and no handler without one", () => {
  expect(Object.keys(handlers).sort()).toEqual(siteOperations.map(({ name }) => name).sort());
});

it("answers that Sites is off, and keeps the MCP tools away", async () => {
  vi.stubEnv("RESLOPE_SITES", "off");
  const owner = await account();
  expect((await call(await manager(owner), "GET", GRANTS)).json).toMatchObject({ code: "sites_disabled" });
});

describe("grants", () => {
  it("are given by the management credential alone", async () => {
    const owner = await account(), site = await artifact(owner), terms = { name: "Blog agent", scopes: ["sites:write", "sites:publish"], artifacts: [site.slug], hostnames: ["Blog.Example.dev"] };
    expect((await call(null, "POST", GRANTS, terms)).status).toBe(401);
    for (const by of [owner, (await grant(await manager(owner), { artifacts: [site.slug] })).token]) {
      const refused = await call(by, "POST", GRANTS, terms);
      expect([refused.status, refused.json.code]).toEqual([403, by === owner ? "management_credential_required" : "insufficient_scope"]);
    }
    const made = await grant(await manager(owner), terms);
    expect(made.token).toMatch(/^rsg_/);
    expect(made.grant).toMatchObject({ name: "Blog agent", artifacts: [site.slug], hostnames: ["blog.example.dev"], allowCreate: false });
    expect(JSON.stringify(await rbacQuery("SELECT * FROM hosted_sites_grants"))).not.toContain(made.token);
    expect((await notices(owner)).at(-1)).toContain("Blog agent");
    expect((await audited("grant_create")).at(-1)).toMatchObject({ owner_id: owner.id, result: "done", via: "http" });
  });

  it("never reach further than the person who gives them", async () => {
    const owner = await account(), other = await account(), theirs = await artifact(other), rsm = await manager(owner);
    expect((await call(rsm, "POST", GRANTS, { name: "x", scopes: ["sites:write"], artifacts: [theirs.slug] })).status).toBe(404);
    expect((await call(rsm, "POST", GRANTS, { name: "x", scopes: ["domains:admin"] })).json.code).toBe("role_required");
    expect((await call(rsm, "POST", GRANTS, { name: "x", scopes: ["sites:write"], adminOptions: { trustLocal: true } })).json.code).toBe("option_without_scope");
    expect((await call(rsm, "POST", GRANTS, { name: "x", scopes: ["everything"] })).json.code).toBe("invalid_input");
    expect((await call(rsm, "POST", GRANTS, { name: "x", scopes: ["sites:write"], expiresInDays: 91 })).status).toBe(400);
  });

  it("change and end from the next request", async () => {
    const owner = await account(), site = await artifact(owner), rsm = await manager(owner), { token, grant: { id } } = await grant(rsm, { artifacts: [site.slug] });
    const read = () => call(token, "GET", `/api/v1/artifacts/${site.slug}/site-policy`);
    expect((await read()).json).toEqual({ require_review: false });
    expect((await call(rsm, "PATCH", `${GRANTS}/${id}`, { artifacts: [] })).json.grant).toMatchObject({ artifacts: [], scopes: ["sites:write"], name: "Agent" });
    expect((await read()).status).toBe(404);
    expect((await call(await manager(await account()), "DELETE", `${GRANTS}/${id}`)).status).toBe(404);
    expect((await call(rsm, "DELETE", `${GRANTS}/${id}`)).status).toBe(200);
    expect((await read()).json.code).toBe("invalid_token");
    expect((await call(rsm, "PATCH", `${GRANTS}/${id}`, { name: "Again" })).json.code).toBe("grant_ended");
  });

  it("open nothing outside Sites, whatever cookie comes along", async () => {
    const owner = await account(), site = await artifact(owner), { token } = await grant(await manager(owner), { artifacts: [site.slug] });
    for (const path of ["/api/v1/auth/me", "/api/v1/me/tokens", "/s/" + site.slug, `/api/v1/artifacts/${site.slug}`]) {
      expect((await call(token, "GET", path, undefined, { cookie: owner.cookie })).json?.code, path).toBe("agent_token_restricted");
    }
  });
});

describe("the management credential", () => {
  const issuer = "https://login.example", audience = "https://app.example.org/manage";
  async function provider(subject: string) {
    vi.stubEnv("RESLOPE_OIDC_ISSUER", issuer);
    vi.stubEnv("RESLOPE_OIDC_CLIENT_ID", "app");
    vi.stubEnv("RESLOPE_OIDC_CLIENT_SECRET", "secret");
    vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "work.example");
    vi.stubEnv("RESLOPE_MANAGEMENT_OIDC_AUDIENCE", audience);
    const pair = await generateKeyPair("ES256"), jwk = { ...await exportJWK(pair.publicKey), kid: "k", alg: "ES256", use: "sig" };
    __setEmaFetchForTests(async url => url.endsWith("openid-configuration") ? Response.json({ issuer, jwks_uri: issuer + "/jwks" }) : Response.json({ keys: [jwk] }));
    let count = 0;
    return (claims: Record<string, unknown> = {}) => {
      const now = Math.floor(Date.now() / 1000);
      return new SignJWT({ iss: issuer, sub: subject, aud: audience, scope: "openid reslope:management", email_verified: true, jti: `j${count++}`, iat: now, exp: now + 300, ...claims })
        .setProtectedHeader({ alg: "ES256", kid: "k" }).sign(pair.privateKey);
    };
  }
  const PATH = "/api/v1/auth/management-credential";

  it("comes from a token that the sign-in provider made for this purpose, once", async () => {
    const owner = await account(), [{ provider_subject }] = await rbacQuery("SELECT provider_subject FROM users WHERE id=$1", [owner.id]), token = await provider(String(provider_subject));
    const idToken = await token(), made = await call(null, "POST", PATH, { idToken });
    expect(made.status).toBe(200);
    expect((await call(made.json.credential, "GET", GRANTS)).json).toEqual({ grants: [] });
    expect((await call(null, "POST", PATH, { idToken })).status).toBe(401);
    for (const claims of [{ aud: "app" }, { aud: [audience, "app"] }, { scope: "openid" }, { email_verified: false }, { exp: Math.floor(Date.now() / 1000) + 86_400 }, { sub: "stranger" }]) {
      expect((await call(null, "POST", PATH, { idToken: await token(claims) })).status, JSON.stringify(claims)).toBe(401);
    }
    expect((await notices(owner))[0]).toContain("management credential");
    expect((await call(made.json.credential, "DELETE", PATH)).json).toEqual({ revoked: true });
    expect((await call(made.json.credential, "GET", GRANTS)).status).toBe(401);
  });

  it("is never given to an agent token, a personal token or the operator", async () => {
    vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator-token-for-tests-0123456789");
    const owner = await account(), [{ provider_subject }] = await rbacQuery("SELECT provider_subject FROM users WHERE id=$1", [owner.id]), token = await provider(String(provider_subject));
    const personal = (await call(owner, "POST", "/api/v1/me/tokens", { name: "Ordinary" })).json.token as string, admin = await account("admin");
    vi.stubEnv("RESLOPE_ADMIN_EMAILS", admin.email);
    for (const by of ["operator-token-for-tests-0123456789", (await grant(await manager(owner), {})).token, await manager(owner), personal]) {
      expect((await call(by, "POST", PATH, { idToken: await token() })).json.code).toBe("credential_not_accepted");
    }
    // An administrator has no way to one for somebody else: not with their session, and not with the own credential.
    expect((await call(admin, "POST", PATH, {})).status).toBe(400);
    expect((await call(admin, "POST", GRANTS, { name: "Mine", scopes: ["sites:write"] })).json.code).toBe("management_credential_required");
    expect((await call(await manager(admin), "GET", GRANTS)).json.grants).toEqual([]);
    expect((await rbacQuery("SELECT id FROM hosted_sites_managers WHERE user_id=$1 AND origin='oidc'", [owner.id])).length, "the two that this test put there").toBe(2);
  });

  it("does nothing but manage", async () => {
    const owner = await account(), site = await artifact(owner), rsm = await manager(owner);
    expect((await call(rsm, "GET", "/api/v1/auth/me")).json.code).toBe("agent_token_restricted");
    expect((await call(rsm, "PUT", `/api/v1/artifacts/${site.slug}/site-policy`, { require_review: true })).json).toEqual({ require_review: true });
  });

  it("is made on the server only where a single account can sign in", async () => {
    const owner = await account(), make = (email: string) => rbacTransaction(q => bootstrapManager(q, email, Date.now()));
    await expect(make("else@work.example")).rejects.toMatchObject({ code: "unknown_account" });
    expect((await make(owner.email.toUpperCase())).credential).toMatch(/^rsm_/);
    await account();
    await expect(make(owner.email)).rejects.toMatchObject({ code: "multi_user" });
    vi.stubEnv("RESLOPE_CLOUD", "on");
    vi.stubEnv("RESLOPE_SITES_DEFAULT_DOMAIN", "sites.example.net");
    await expect(make(owner.email)).rejects.toMatchObject({ code: "multi_user" });
  });
});

describe("the audit log", () => {
  it("shows the owner changes and refused attempts, page by page", async () => {
    const owner = await account(), site = await artifact(owner), rsm = await manager(owner), { token, grant: { id } } = await grant(rsm, { artifacts: [site.slug] });
    await call(token, "PUT", `/api/v1/artifacts/${site.slug}/site-policy`, { require_review: false });
    await call(rsm, "PUT", `/api/v1/artifacts/${site.slug}/site-policy`, { require_review: true });
    const all = (await call(owner, "GET", "/api/v1/me/sites/audit")).json.entries;
    expect(all.map((row: any) => [row.action, row.result])).toEqual([["policy_set", "done"], ["policy_set", "denied"], ["grant_create", "done"]]);
    expect(all[0]).toMatchObject({ slug: site.slug, before: { require_review: false }, after: { require_review: true } });
    const first = (await call(rsm, "GET", "/api/v1/me/sites/audit?limit=2")).json;
    expect((await call(rsm, "GET", "/api/v1/me/sites/audit?limit=2&cursor=" + first.nextCursor)).json).toMatchObject({ entries: [all[2]], nextCursor: null });
    expect((await call(rsm, "GET", "/api/v1/me/sites/audit?grantId=" + id)).json.entries).toHaveLength(1);
    expect((await call(await account(), "GET", "/api/v1/me/sites/audit")).json.entries).toEqual([]);
    // The refused attempt belongs to the site that it was about.
    expect((await call(owner, "GET", "/api/v1/me/sites/audit?slug=" + site.slug)).json.entries.map((entry: { result: string }) => entry.result)).toContain("denied");
  });

  it("puts what matters into the notifications, and lets the person mark it as read", async () => {
    const owner = await account(), badge = async () => (await call(owner, "GET", "/api/v1/notifications?badge=1")).json.hasUnread;
    expect(await badge()).toBe(false);
    await grant(await manager(owner), { name: "News" });
    expect(await badge()).toBe(true);
    const [item] = (await call(owner, "GET", "/api/v1/notifications?unread=1")).json.items;
    expect(item).toMatchObject({ available: false, readAt: null, notice: expect.stringContaining("News") });
    await call(owner, "POST", "/api/v1/notifications", { id: item.id });
    expect(await badge()).toBe(false);
    expect((await call(owner, "GET", "/api/v1/notifications?unread=1")).json.items).toEqual([]);
    expect((await call(owner, "GET", "/api/v1/notifications")).json.items).toHaveLength(1);
  });
});

describe("an artifact that is on its own host name", () => {
  const session = (by: { id: string; cookie: string }) => ({ id: "web", userId: by.id });
  it("is published only by somebody with site.publish", async () => {
    const owner = await account(), site = await artifact(owner);
    await onHost(site, owner, "www.example.dev");
    const pt = { id: "pt:x", userId: owner.id };
    const change = (by: { id: string; userId: string }) => rbacTransaction(async q => (await import("@/lib/site-publishing")).assertMayPublish(q, (await getSite(site.id))!, by, site.version));
    await expect(change(pt)).rejects.toMatchObject({ code: "site_publish_required" });
    await expect(change(session(await account()))).rejects.toMatchObject({ code: "site_publish_required" });
    await expect(change(session(owner))).resolves.toBeUndefined();
    const rsm = await manager(owner), few = await grant(rsm, { scopes: ["sites:write", "sites:publish"], artifacts: [site.slug] });
    await expect(change({ id: "agt:" + few.grant.id, userId: owner.id })).rejects.toMatchObject({ details: { hostnames: ["www.example.dev"] } });
    const full = await grant(rsm, { scopes: ["sites:publish"], artifacts: [site.slug], hostnames: ["www.example.dev"] });
    await expect(change({ id: "agt:" + full.grant.id, userId: owner.id })).resolves.toBeUndefined();
    await call(rsm, "PUT", `/api/v1/artifacts/${site.slug}/site-policy`, { require_review: true });
    await expect(change({ id: "agt:" + full.grant.id, userId: owner.id })).rejects.toMatchObject({ code: "review_required" });
  });

  it("counts a generation with each publication", async () => {
    const owner = await account(), site = await artifact(owner), state = () => readState(rbacQuery, site.id);
    expect(await state()).toMatchObject({ generation: 0, activated: false });
    await onHost(site, owner, "www.example.dev");
    expect((await state()).activated).toBe(true);
    expect(await bump(rbacQuery, site.id)).toBe(1);
  });
});
