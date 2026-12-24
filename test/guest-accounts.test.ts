import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
import { __resetDiscoveryForTests, beginLogin, completeLogin } from "@/lib/oidc";
import { closeDbForTests, rbacQuery, rbacTransaction } from "@/lib/db";
import { searchUsers, upsertUser } from "@/lib/db-accounts";
import { getSite, listSiteSummaries } from "@/lib/db-sites";
import { createId } from "@/lib/metadata-model";
import { createSite, forkSite } from "@/lib/sites";
import { mintSession, resolveSession } from "@/lib/session";
import { readableForkVersion, canReadSite, canReadVersion, readableVersionFilter, resolveShareAccess } from "@/lib/share";
import { describePermissions, requirePermission } from "@/lib/authz";
import { siteSharingChange } from "@/lib/application/main-sharing";
import { getSiteSharing } from "@/lib/main-link";
import { searchSites } from "@/lib/lookup";
import { readTagCatalog } from "@/lib/tags";
import { resolveCommentAccess } from "@/lib/comments/access";
import { describeCommentPermissions } from "@/lib/comments/permissions";
import { authorizationSubjects } from "@/lib/authorization";
import { syncGuestMarkers } from "@/lib/guest-markers";
import { isGuestUser } from "@/lib/guest";
import { POST as createShareRoute } from "@/lib/application/shares";
import { PATCH as editShareRoute } from "@/lib/application/share-item";
import { PUT as mainSharingRoute } from "@/lib/application/main-sharing";
import { PUT as visibilityRoute } from "@/lib/application/sharing";
import { POST as bindingRoute } from "@/lib/application/account/bindings";
import { POST as ownershipRoute } from "@/lib/application/site-ownership";
import { PUT as settingsRoute } from "@/lib/application/account/admin-settings";
import { updateSettings } from "@/lib/settings";
import { judgeSignIn, outsidersMaySignIn, signInRules, type SignInRules } from "@/lib/sign-in-policy";
import { config } from "@/lib/config";
import type { User } from "@/lib/types";

const origin = "https://hub.example";
const ISSUER = "https://idp.example/oidc";
const CLIENT_ID = "test-client";

let seq = 0;
async function account(email: string | null, verified = true): Promise<{ user: User; cookie: string; request: (path?: string, init?: RequestInit) => Request }> {
  const user = await upsertUser({ authProvider: "oidc", providerSubject: createId(`u${seq++}`), email, emailVerified: verified, displayName: email ?? "nobody", avatarUrl: null });
  const { cookie } = await mintSession(new Request(origin), user.id);
  const value = cookie.split(";")[0];
  return {
    user, cookie: value,
    request: (path = "/", init: RequestInit = {}) => new Request(origin + path, { ...init, headers: { cookie: value, origin, "content-type": "application/json", ...(init.headers ?? {}) } }),
  };
}
const anonymous = () => new Request(origin);
const ctx = (slug: string) => ({ params: Promise.resolve({ slug }) });
const json = (body: unknown, method = "PUT") => ({ method, body: JSON.stringify(body) });

async function teamSite(owner: Awaited<ReturnType<typeof account>>, audience: "private" | "login" | "tenant" | "anyone" | "public", html = "<h1>Team work</h1>") {
  const { site } = await createSite({ mode: "paste", html }, { ownerId: owner.user.id });
  await siteSharingChange(owner.request(), site.id, { action: "custom", policy: { audience, comments: true } });
  return (await getSite(site.id))!;
}

beforeEach(() => {
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "work.example");
  vi.stubEnv("RESLOPE_GUEST_SIGN_IN", "1");
  vi.stubEnv("RESLOPE_PUBLIC_URL", origin);
});
afterEach(async () => {
  await closeDbForTests();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("guest sign-in", () => {
  let keys: { privateKey: CryptoKey; publicKey: CryptoKey };
  let idToken: string | null = null;
  beforeEach(async () => {
    vi.stubEnv("RESLOPE_OIDC_ISSUER", ISSUER);
    vi.stubEnv("RESLOPE_OIDC_CLIENT_ID", CLIENT_ID);
    vi.stubEnv("RESLOPE_OIDC_CLIENT_SECRET", "shh");
    keys = await generateKeyPair("RS256");
    __resetDiscoveryForTests();
    const jwk = { ...(await exportJWK(keys.publicKey)), kid: "k1", alg: "RS256" };
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith("/.well-known/openid-configuration")) return Response.json({ issuer: ISSUER, authorization_endpoint: `${ISSUER}/auth`, token_endpoint: `${ISSUER}/token`, jwks_uri: `${ISSUER}/jwks` });
      if (url.endsWith("/jwks")) return Response.json({ keys: [jwk] });
      if (url.endsWith("/token")) return Response.json({ id_token: idToken });
      throw new Error(`unexpected fetch: ${url}`);
    }));
  });
  async function login(claims: Record<string, unknown>, opts: { silent?: boolean; guest?: boolean } = {}) {
    const { url, cookie } = await beginLogin(new Request(`${origin}/api/auth/login`), "/", opts.silent, false, opts.guest);
    const params = new URL(url).searchParams;
    idToken = await new SignJWT({ sub: createId("sub"), nonce: params.get("nonce"), ...claims }).setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(ISSUER).setAudience(CLIENT_ID).setIssuedAt().setExpirationTime("5m").sign(keys.privateKey);
    return completeLogin(new Request(`${origin}/api/auth/callback`, { headers: { cookie: cookie.split(";")[0] } }), "code", params.get("state")!);
  }

  it("keeps the team account chooser unless the person asks to sign in as a guest", async () => {
    expect(new URL((await beginLogin(new Request(origin), "/")).url).searchParams.get("hd")).toBe("work.example");
    expect(new URL((await beginLogin(new Request(origin), "/", false, false, true)).url).searchParams.get("hd")).toBeNull();
    expect(new URL((await beginLogin(new Request(origin), "/", true, false, true)).url).searchParams.get("hd")).toBe("work.example");
    vi.stubEnv("RESLOPE_GUEST_SIGN_IN", "");
    expect(new URL((await beginLogin(new Request(origin), "/", false, false, true)).url).searchParams.get("hd")).toBe("work.example");
  });

  it("admits a verified outsider interactively, never unverified and never silently", async () => {
    expect((await login({ email: "ann@gmail.com", email_verified: true }, { guest: true })).email).toBe("ann@gmail.com");
    await expect(login({ email: "ann@gmail.com", email_verified: false }, { guest: true })).rejects.toThrow(/verified/);
    await expect(login({ email: "ann@gmail.com", email_verified: true }, { silent: true })).rejects.toThrow();
    vi.stubEnv("RESLOPE_GUEST_SIGN_IN", "");
    await expect(login({ email: "ann@gmail.com", email_verified: true }, { guest: true })).rejects.toThrow(/limited to @work\.example/);
  });

  describe("the sign-in policy (open / restricted + allowlist)", () => {
    afterEach(async () => { await updateSettings({ signInPolicy: null, signInDomains: null, signInEmails: null }, null); });

    it("keeps every existing deployment as it was when nothing is configured", () => {
      expect(signInRules().mode).toBe("open");                     // company domains + RESLOPE_GUEST_SIGN_IN
      vi.stubEnv("RESLOPE_GUEST_SIGN_IN", "");
      expect(signInRules()).toMatchObject({ mode: "restricted", domains: [], emails: [] }); // work.example only, as today
      vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "");
      expect(signInRules().mode).toBe("open");                     // no domains: anyone, as today
      vi.stubEnv("RESLOPE_SIGN_IN_POLICY", "restricted");
      vi.stubEnv("RESLOPE_SIGN_IN_EMAILS", "Ann@Gmail.com, bob@x.io");
      expect(config.signIn).toMatchObject({ mode: "restricted", emails: ["ann@gmail.com", "bob@x.io"] });
    });

    it("judges members, listed guests and everyone else", () => {
      const rules: SignInRules = { mode: "restricted", companyDomains: ["work.example"], domains: ["partner.io"], emails: ["ann@gmail.com"] };
      const v = (email: string, emailVerified = true, r = rules) => judgeSignIn({ email, emailVerified }, r);
      expect(v("alex@work.example")).toBe("member");
      expect(v("x@eu.work.example")).toBe("member");
      expect(v("ANN@gmail.com")).toBe("guest");
      expect(v("ann@gmail.com", false)).toBe("refused");
      expect(v("joe@partner.io")).toBe("guest");
      expect(v("bob@gmail.com")).toBe("refused");
      expect(v("ann@gmail.com.evil.io")).toBe("refused");
      expect(v("bob@gmail.com", true, { ...rules, mode: "open" })).toBe("guest");
      expect(v("bob@gmail.com", false, { ...rules, mode: "open" })).toBe("refused");
      const noCompany = { ...rules, companyDomains: [] };
      expect(v("ann@gmail.com", true, noCompany)).toBe("member");  // no company domains: no guests
      expect(v("bob@gmail.com", true, noCompany)).toBe("refused");
      expect(v("bob@gmail.com", false, { ...noCompany, mode: "open" })).toBe("member");
      expect(outsidersMaySignIn({ ...rules, domains: [], emails: [] })).toBe(false);
      expect(outsidersMaySignIn(rules)).toBe(true);
    });

    it("restricted: refuses unlisted outsiders with a clear message, admits listed ones as guests", async () => {
      await updateSettings({ signInPolicy: "restricted", signInEmails: "ann.list@gmail.com" }, null);
      expect((await login({ email: "alex@work.example", email_verified: true })).email).toBe("alex@work.example");
      expect((await login({ email: "Ann.List@gmail.com", email_verified: true }, { guest: true })).email).toBe("Ann.List@gmail.com");
      await expect(login({ email: "bob@gmail.com", email_verified: true }, { guest: true })).rejects.toThrow(/limited to @work\.example accounts and addresses an administrator has allowed/);
      await expect(login({ email: "ann.list@gmail.com", email_verified: true }, { silent: true })).rejects.toThrow();
      expect(new URL((await beginLogin(new Request(origin), "/", false, false, true)).url).searchParams.get("hd")).toBeNull();
      await updateSettings({ signInEmails: null }, null);
      vi.stubEnv("RESLOPE_GUEST_SIGN_IN", "");
      expect(new URL((await beginLogin(new Request(origin), "/", false, false, true)).url).searchParams.get("hd")).toBe("work.example");
    });

    it("applies to sessions already issued: taking an address off the list signs it out", async () => {
      await updateSettings({ signInPolicy: "restricted", signInEmails: "ann.session@gmail.com" }, null);
      const ann = await account("ann.session@gmail.com");
      const member = await account("dev@work.example");
      const bob = await account("bob.session@gmail.com");
      expect(await resolveSession(ann.request())).toMatchObject({ userId: ann.user.id, guest: true });
      expect(await resolveSession(bob.request())).toBeNull();
      await updateSettings({ signInEmails: "other@gmail.com" }, null);
      expect(await resolveSession(ann.request())).toBeNull();
      expect(await resolveSession(member.request())).toMatchObject({ userId: member.user.id });
      await updateSettings({ signInPolicy: "open" }, null);
      expect(await resolveSession(bob.request())).toMatchObject({ guest: true });
    });

    it("is edited through the admin API, validated, and audited as additions and removals", async () => {
      vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "api-token");
      const put = (values: Record<string, unknown>) => settingsRoute(new Request(`${origin}/api/v1/admin/settings`, { method: "PUT", headers: { authorization: "Bearer api-token", "content-type": "application/json", "x-forwarded-proto": "https" }, body: JSON.stringify({ values }) }));
      expect((await put({ signInEmails: "not-an-address" })).status).toBe(400);
      expect((await put({ signInPolicy: "closed" })).status).toBe(400);
      expect((await put({ signInPolicy: "restricted", signInEmails: "a.audit@gmail.com\nb.audit@gmail.com" })).status).toBe(200);
      expect(signInRules()).toMatchObject({ mode: "restricted", emails: ["a.audit@gmail.com", "b.audit@gmail.com"] });
      expect((await put({ signInEmails: "b.audit@gmail.com, c.audit@gmail.com" })).status).toBe(200);
      const rows = await rbacQuery("SELECT * FROM admin_log WHERE action='settings.update' ORDER BY created_at");
      const log = JSON.stringify(rows);
      expect(log).toContain("signInPolicy=restricted");
      expect(log).toContain("signInEmails: +c.audit@gmail.com -a.audit@gmail.com");
    });
  });
});

describe("guest sessions", () => {
  it("resolve as guests while guest sign-in is on, and as nobody otherwise", async () => {
    const team = await account("alex@work.example");
    const guest = await account("ann@gmail.com");
    const unverified = await account("bob@gmail.com", false);
    expect(await resolveSession(team.request())).toMatchObject({ userId: team.user.id });
    expect((await resolveSession(team.request()))?.guest).toBeUndefined();
    expect(await resolveSession(guest.request())).toMatchObject({ userId: guest.user.id, guest: true });
    expect(await resolveSession(unverified.request())).toBeNull();
    expect((await rbacQuery("SELECT guest_since FROM users WHERE id=$1", [guest.user.id]))[0].guest_since).not.toBeNull();
    expect((await rbacQuery("SELECT guest_since FROM users WHERE id=$1", [team.user.id]))[0].guest_since).toBeNull();
    vi.stubEnv("RESLOPE_GUEST_SIGN_IN", "0");
    expect(await resolveSession(guest.request())).toBeNull();
  });

  it("re-derives every marker from the configured domains on start", async () => {
    const team = await account("alex@work.example");
    const guest = await account("ann@gmail.com");
    const lookalike = await account("eve@evil-work.example");
    const sub = await account("ops@tools.work.example");
    await rbacQuery("UPDATE users SET guest_since=NULL");
    await rbacQuery("UPDATE users SET guest_since=1 WHERE id=$1", [team.user.id]);
    await rbacTransaction((q) => syncGuestMarkers(q, ["work.example"]));
    const marks = Object.fromEntries((await rbacQuery("SELECT id,guest_since FROM users")).map((r) => [r.id, r.guest_since != null]));
    expect(marks[team.user.id]).toBe(false);
    expect(marks[sub.user.id]).toBe(false);
    expect(marks[guest.user.id]).toBe(true);
    expect(marks[lookalike.user.id]).toBe(true);
    await rbacTransaction((q) => syncGuestMarkers(q, []));
    expect((await rbacQuery("SELECT id FROM users WHERE guest_since IS NOT NULL"))).toEqual([]);
  });
});

describe("what a guest can read", () => {
  it("never team or signed-in artifacts; public, unlisted and e-mail shares like anyone", async () => {
    const owner = await account("alex@work.example");
    const colleague = await account("ana@work.example");
    const guest = await account("ann@gmail.com");
    for (const [audience, guestReads, anonReads] of [["login", false, false], ["tenant", false, false], ["private", false, false], ["anyone", true, true], ["public", true, true]] as const) {
      const site = await teamSite(owner, audience);
      expect([audience, await canReadSite(guest.request(), site)]).toEqual([audience, guestReads]);
      expect(await canReadSite(anonymous(), site)).toBe(anonReads);
      expect(await canReadSite(colleague.request(), site)).toBe(audience !== "private");
      expect(await canReadVersion(guest.request(), site, site.currentVersionId!)).toBe(guestReads);
      expect((await readableVersionFilter(guest.request(), site))(site.currentVersionId!)).toBe(guestReads);
      await expect(requirePermission(guest.request(), site, "site.source.export")).rejects.toThrow();
      expect(Boolean(await readableForkVersion(guest.request(), site, await resolveSession(guest.request())))).toBe(guestReads);
    }
  });

  it("opens share links naming their e-mail or open to anyone, never signed-in (team) links", async () => {
    const owner = await account("alex@work.example");
    const colleague = await account("ana@work.example");
    const guest = await account("ann.share@gmail.com");
    const site = await teamSite(owner, "private");
    const mint = async (body: Record<string, unknown>, emails?: string[]) => {
      const response = await createShareRoute(owner.request(`/api/v1/artifacts/${site.slug}/shares`, json(body, "POST")), ctx(site.slug));
      expect(response.status).toBe(201);
      const created = await response.json();
      if (emails) {
        const edited = await editShareRoute(owner.request(`/api/v1/artifacts/${site.slug}/shares/${created.share.id}`, json({ grants: emails.map((email) => ({ email })) }, "PATCH")), { params: Promise.resolve({ slug: site.slug, shareId: created.share.id }) });
        expect(edited.status).toBe(200);
      }
      return created.token as string;
    };
    const login = await mint({ policy: "login" });
    const people = await mint({ policy: "people" }, ["ann.share@gmail.com"]);
    const other = await mint({ policy: "people" }, ["zed@gmail.com"]);
    const open = await mint({ policy: "public" });
    expect(await resolveShareAccess(guest.request(), login)).toMatchObject({ ok: false, reason: "notInvited" });
    expect((await resolveShareAccess(colleague.request(), login)).ok).toBe(true);
    expect((await resolveShareAccess(guest.request(), people)).ok).toBe(true);
    expect(await resolveShareAccess(guest.request(), other)).toMatchObject({ ok: false, reason: "notInvited" });
    expect((await resolveShareAccess(guest.request(), open)).ok).toBe(true);
  });

  it("is left out of tenant, named and everyone grants; everyone opens read-only as for anyone", async () => {
    const owner = await account("alex@work.example");
    const colleague = await account("ana@work.example");
    const guest = await account("ann@gmail.com");
    const site = await teamSite(owner, "private");
    const bind = (type: string, user: string | null, tenant: string | null, role: string) => rbacQuery(
      "INSERT INTO role_bindings(id,subject_type,subject_user_id,subject_tenant_id,resource_type,resource_tenant_id,resource_site_id,role_id,created_by,created_at,updated_at) VALUES($1,$2,$3,$4,'site',NULL,$5,$6,NULL,1,1)",
      [createId("binding"), type, user, tenant, site.id, role]);
    await bind("user", guest.user.id, null, "editor");
    await bind("tenant", null, site.tenantId, "editor");
    expect(await canReadSite(guest.request(), site)).toBe(false);
    expect((await describePermissions(guest.request(), site)).canEditContent).toBe(false);
    expect((await describePermissions(colleague.request(), site)).canEditContent).toBe(true);
    await bind("everyone", null, null, "editor");
    expect(await canReadSite(guest.request(), site)).toBe(true);
    expect(await canReadSite(anonymous(), site)).toBe(true);
    expect((await describePermissions(guest.request(), site)).canEditContent).toBe(false);
    expect(await rbacQuery("SELECT site_id FROM authorization_site_members WHERE user_id=$1", [guest.user.id])).toEqual([]);
  });

  it("finds nothing of the team's in search, tags or the feed", async () => {
    const owner = await account("alex@work.example");
    const colleague = await account("ana@work.example");
    const guest = await account("ann@gmail.com");
    const team = await teamSite(owner, "login", "<h1>Secret roadmap</h1>");
    const open = await teamSite(owner, "public", "<h1>Public roadmap</h1>");
    for (const site of [team, open]) await rbacQuery("INSERT INTO site_tags(site_id,tag,added_by,added_at) VALUES($1,$2,$3,1)", [site.id, site === team ? "project:secret" : "project:open", owner.user.id]);
    const slugs = async (user: User) => (await searchSites({ userId: user.id, anonId: null }, "", 50, [])).map((h) => h.slug);
    const tagged = async (user: User, tag: string) => (await searchSites({ userId: user.id, anonId: null }, "", 50, [tag])).map((h) => h.slug);
    expect(await tagged(guest.user, "project:secret")).toEqual([]);
    expect(await tagged(colleague.user, "project:secret")).toEqual([team.slug]);
    expect(await tagged(guest.user, "project:open")).toEqual([open.slug]);
    expect(await slugs(guest.user)).toEqual([]);
    const tags = async (user: User) => (await readTagCatalog(user.id)).tags.map((t) => t.tag);
    expect(await tags(guest.user)).not.toContain("project:secret");
    expect(await tags(colleague.user)).toContain("project:secret");
    const feed = (await listSiteSummaries({ userId: guest.user.id, anonId: null })).map((s) => s.slug);
    expect(feed).not.toContain(team.slug);
  });

  it("does not join discussions open to signed-in readers, and finds no people", async () => {
    const owner = await account("alex@work.example");
    const colleague = await account("ana@work.example");
    const guest = await account("ann@gmail.com");
    const site = await teamSite(owner, "public");
    await rbacQuery("UPDATE site_comment_settings SET main_policy='login',reader_access=0 WHERE site_id=$1", [site.id]);
    const scope = { siteId: site.id, versionId: site.currentVersionId!, entry: { kind: "main" as const } };
    expect(describeCommentPermissions(await resolveCommentAccess(colleague.request(), site, scope)).canRead).toBe(true);
    const guestPermissions = describeCommentPermissions(await resolveCommentAccess(guest.request(), site, scope));
    expect(guestPermissions.canRead).toBe(false);
    expect(guestPermissions.canCreate).toBe(false);
    expect(await searchUsers("ana", guest.user.id)).toEqual([]);
    expect((await searchUsers("ann", colleague.user.id)).map((u) => u.id)).not.toContain(guest.user.id);
    expect((await searchUsers("ana", owner.user.id)).map((u) => u.id)).toContain(colleague.user.id);
  });
});

describe("what a guest can publish", () => {
  it("creates private artifacts whatever the deployment defaults say", async () => {
    vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", "public");
    vi.stubEnv("RESLOPE_DEFAULT_AUDIENCE", "login");
    const guest = await account("ann@gmail.com");
    const colleague = await account("ana@work.example");
    await resolveSession(guest.request());
    const { site } = await createSite({ mode: "paste", html: "<h1>Mine</h1>" }, { ownerId: guest.user.id });
    const fresh = (await getSite(site.id))!;
    expect(fresh.visibility).toBe("private");
    expect((await getSiteSharing(fresh)).policy.audience).toBe("private");
    expect(await canReadSite(anonymous(), fresh)).toBe(false);
    expect(await canReadSite(colleague.request(), fresh)).toBe(false);
    expect(await canReadSite(guest.request(), fresh)).toBe(true);
    expect((await describePermissions(guest.request(), fresh)).canEditContent).toBe(true);
  });

  it("refuses every wider access, grant and non-people link on a guest's artifact", async () => {
    const guest = await account("ann@gmail.com");
    const colleague = await account("ana@work.example");
    await resolveSession(guest.request());
    const { site } = await createSite({ mode: "paste", html: "<h1>Mine</h1>" }, { ownerId: guest.user.id });
    for (const visibility of ["team", "unlisted", "public"]) {
      const response = await visibilityRoute(guest.request(`/api/v1/artifacts/${site.slug}/sharing`, json({ visibility })), ctx(site.slug));
      expect([visibility, response.status]).toEqual([visibility, 403]);
    }
    expect((await visibilityRoute(guest.request(`/api/v1/artifacts/${site.slug}/sharing`, json({ visibility: "private" })), ctx(site.slug))).status).toBe(200);
    for (const audience of ["login", "tenant", "anyone", "public", "passcode"]) {
      const response = await mainSharingRoute(guest.request(`/api/v1/artifacts/${site.slug}/main-sharing`, json({ action: "custom", policy: { audience, comments: true } })), ctx(site.slug));
      expect([audience, response.status]).toEqual([audience, 403]);
    }
    for (const policy of ["public", "login", "passcode"]) {
      const response = await createShareRoute(guest.request(`/api/v1/artifacts/${site.slug}/shares`, json({ policy }, "POST")), ctx(site.slug));
      expect([policy, response.status]).toEqual([policy, 403]);
    }
    expect((await createShareRoute(guest.request(`/api/v1/artifacts/${site.slug}/shares`, json({ policy: "people", emails: ["ana@work.example"] }, "POST")), ctx(site.slug))).status).toBe(201);
    for (const subject of [{ type: "everyone" }, { type: "tenant", id: site.tenantId }, { type: "user", id: colleague.user.id }]) {
      const response = await bindingRoute(guest.request("/api/v1/authorization/bindings", json({ resource: { type: "site", id: site.id }, subject, roleId: "viewer" }, "POST")));
      expect([subject.type, response.status]).toEqual([subject.type, 403]);
    }
    const fresh = (await getSite(site.id))!;
    expect(fresh.visibility).toBe("private");
    expect((await getSiteSharing(fresh)).policy.audience).toBe("private");
    expect(await canReadSite(anonymous(), fresh)).toBe(false);
    expect(await canReadSite(colleague.request(), fresh)).toBe(false);
    expect((await authorizationSubjects(guest.request(`/api/v1/authorization/subjects?type=user&q=a`), { type: "site", id: site.id })).subjects).toEqual([]);
  });

  it("forks a public artifact into a private copy", async () => {
    const owner = await account("alex@work.example");
    const guest = await account("ann@gmail.com");
    await resolveSession(guest.request());
    const source = await teamSite(owner, "public");
    const forked = await forkSite(source.slug, { ownerId: guest.user.id });
    const copy = (await getSite(forked!.site.id))!;
    expect(copy.visibility).toBe("private");
    expect(await canReadSite(anonymous(), copy)).toBe(false);
  });

  it("is never given a role or an artifact by the team", async () => {
    const owner = await account("alex@work.example");
    const guest = await account("ann@gmail.com");
    await resolveSession(guest.request());
    expect(await isGuestUser(guest.user.id)).toBe(true);
    const site = await teamSite(owner, "private");
    const grant = await bindingRoute(owner.request("/api/v1/authorization/bindings", json({ resource: { type: "site", id: site.id }, subject: { type: "user", id: guest.user.id }, roleId: "viewer" }, "POST")));
    expect(grant.status).toBe(403);
    const transfer = await ownershipRoute(owner.request(`/api/v1/artifacts/${site.slug}/ownership`, json({ email: "ann@gmail.com" }, "POST")), ctx(site.slug));
    expect(transfer.status).toBe(403);
    expect((await getSite(site.id))!.ownerId).toBe(owner.user.id);
  });
});
