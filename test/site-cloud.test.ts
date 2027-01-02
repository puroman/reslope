import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hostGate, siteConfig } from "@reslope/contracts/hosted-sites";
import { recheckReputation } from "@/lib/application/hosted-sites/cloud";
import { startBrowserLogin } from "@/lib/application/identity/browser";
import { config } from "@/lib/config";
import { rbacQuery } from "@/lib/db";
import { __resetCertificatesForTests, hostedSiteReader } from "@/lib/hosted-site-reader";
import { __resetDiscoveryForTests } from "@/lib/oidc";
import { createSite } from "@/lib/sites";
import { __setSiteDnsForTests } from "@/lib/site-dns";
import { __setReputationForTests } from "@/lib/site-reputation";
import { __setShareCertificateForTests } from "@/lib/site-shares";
import { enterApp } from "@/lib/workspace-gate";
import { account, audited, call, grant, manager, notices, sitesOff, sitesOn, visitor, type Account } from "./fixtures/sites-api";
import { routes } from "./fixtures/page-routes";

const txt = new Map<string, string[]>();
beforeEach(() => {
  sitesOn({ RESLOPE_CLOUD: "on", RESLOPE_SITES_DEFAULT_DOMAIN: "sites.example.net", RESLOPE_CLOUD_DOMAIN: "cloud.example.com", RESLOPE_ABUSE_CONTACT: "abuse@example.org" });
  __setSiteDnsForTests({ txt: async name => txt.get(name) ?? [], addresses: async () => [] });
});
afterEach(async () => {
  txt.clear();
  __setSiteDnsForTests(null);
  __setReputationForTests(null);
  __resetCertificatesForTests();
  __resetDiscoveryForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await sitesOff();
});
const TENANTS = "/api/v1/admin/workspaces", POOL = "/api/v1/admin/domains", OWNER = ["sites:bind", "sites:unsandbox", "sites:publish", "sites:write"];

async function server() {
  const admin = await account("admin");
  vi.stubEnv("RESLOPE_ADMIN_EMAILS", admin.email);
  return { admin, token: (await grant(await manager(admin), { scopes: ["tenants:admin", "domains:admin"] })).token };
}
/** A workspace with its administrator and one artifact of theirs. */
async function tenant(token: string, slug: string, quotas = {}) {
  const owner = await account(slug), made = await call(token, "POST", TENANTS, { name: slug.toUpperCase(), slug, administrator: owner.email, quotas });
  expect(made.status, made.text).toBe(200);
  const { id } = made.json.workspace as { id: string };
  return { id, owner, slug, site: await siteIn(id, owner), made: made.json.workspace };
}
type Tenant = Awaited<ReturnType<typeof tenant>>;
async function siteIn(id: string, owner: Account) {
  const { site, version } = await createSite({ mode: "paste", html: "<h1>Site</h1>" }, { ownerId: owner.id, tenantId: id });
  await rbacQuery("UPDATE sites SET visibility='public',draft=FALSE,official_version_id=$2,official_revision=1 WHERE id=$1", [site.id, version.id]);
  return { id: site.id, slug: site.slug, version: version.id };
}
const agent = async ({ owner }: Tenant, slugs: string[], hostnames: string[], scopes = OWNER) => (await grant(await manager(owner), { scopes, artifacts: slugs, hostnames })).token;
const bind = (by: string, site: { slug: string; version: string }, hostname: string) => call(by, "POST", `/api/v1/artifacts/${site.slug}/hosts`, { hostname, enable: site.version });
async function online(of: Tenant, host: string) {
  const bot = await agent(of, [of.site.slug], [host]), bound = await bind(bot, of.site, host);
  expect(bound.status, bound.text).toBe(200);
  return bot;
}
const served = async (host: string) => (await hostedSiteReader.state(host)).kind;
/** A request at the address of the app, as the gateway passes it on. */
async function at(host: string, path: string, by: Account | null = null, method = "GET", body?: object) {
  const app = routes("", new AbortController().signal);
  const answer = await enterApp(siteConfig(process.env)!, new Request("https://" + host + path, { method, body: body && JSON.stringify(body), headers: { host, origin: "https://" + host, ...(body && { "content-type": "application/json" }), ...(by && { cookie: by.cookie }) } }), request => app.fetch(request));
  const text = await answer.text();
  return { status: answer.status, headers: answer.headers, text, json: text.startsWith("{") ? JSON.parse(text) : null };
}

describe("a server of Reslope Cloud", () => {
  it("does not start without domains of its own for sites, and never with same-site host names", () => {
    const base = { RESLOPE_SITES: "on", RESLOPE_CLOUD: "on", RESLOPE_DOMAIN: "app.example.org", RESLOPE_PUBLIC_URL: "https://app.example.org" };
    for (const [env, refusal] of [
      [{}, "domain policy"], [{ RESLOPE_SITES_DEFAULT_DOMAIN: "sites.example.org" }, "separate registrable domains"], [{ RESLOPE_SITES_DEFAULT_DOMAIN: "example.net", RESLOPE_SITES_SAME_SITE: "allow" }, "domain policy"],
      [{ RESLOPE_SITES_DEFAULT_DOMAIN: "example.net", RESLOPE_CLOUD_DOMAIN: "cloud.example.net" }, "separate registrable domains"],
    ] as const) expect(() => siteConfig({ ...base, ...env }), JSON.stringify(env)).toThrow(refusal);
    expect(siteConfig({ ...base, RESLOPE_SITES_DEFAULT_DOMAIN: "example.net" })).toMatchObject({ cloud: true, policy: "deny" });
  });

  it("offers none of this while it is off", async () => {
    vi.stubEnv("RESLOPE_CLOUD", "off");
    const { token } = await server();
    expect((await call(token, "GET", TENANTS)).json.code).toBe("cloud_disabled");
    expect((await call(null, "POST", "/api/v1/abuse-reports", { address: "https://app.example.org/s/x", reason: "x" })).status).toBe(404);
  });

  it("refuses the domain of the app and of the workspaces for sites", async () => {
    const { token } = await server(), acme = await tenant(token, "acme"), own = await agent(acme, [], [], ["domains:admin"]);
    expect((await call(token, "POST", POOL, { domain: "www.example.org", acknowledgeSameSite: true })).json.code).toBe("same_site_denied");
    for (const domain of ["shop.example.com", "www.example.org"]) expect((await call(own, "POST", POOL, { domain, acknowledgeSameSite: true })).status, domain).toBe(422);
    expect((await call(own, "POST", POOL, { domain: "x.example.net" })).json.code).toBe("reserved_hostname");
  });
});

describe("workspaces", () => {
  it("are made, changed, suspended and restored by an agent of the server alone", async () => {
    const { token } = await server(), acme = await tenant(token, "acme", { liveSites: 2 }), host = "acme-shop.sites.example.net";
    expect(acme.made).toMatchObject({ slug: "acme", address: "https://acme.cloud.example.com/", quotas: { liveSites: 2, domains: 10 }, usage: { liveSites: 0 } });
    expect((await call(token, "POST", TENANTS, { name: "Origin", slug: "origin", administrator: acme.owner.email })).json.code).toBe("reserved_name");
    const own = await agent(acme, [acme.site.slug], [host]);
    for (const by of [acme.owner, own]) expect((await call(by, "POST", `${TENANTS}/acme/suspend`, { reason: "x" })).status).toBe(403);
    await online(acme, host);
    expect(await served(host)).toBe("site");
    expect((await call(token, "GET", `${TENANTS}/acme`)).json.workspace).toMatchObject({ usage: { liveSites: 1 }, administrators: [acme.owner.id] });
    expect((await call(token, "POST", `${TENANTS}/acme/suspend`, { reason: "Phishing" })).json.workspace).toMatchObject({ suspendedReason: "Phishing", suspendedAt: expect.any(Number) });
    expect(await served(host)).toBe("missing");
    expect((await call(null, "GET", `/api/v1/artifacts/${acme.site.slug}`)).status).not.toBe(200);
    expect((await at("acme.cloud.example.com", "/api/v1/instance")).json.code).toBe("workspace_suspended");
    expect((await call(own, "GET", `/api/v1/artifacts/${acme.site.slug}/site`)).status).toBe(404);
    expect((await call(token, "POST", `${TENANTS}/acme/restore`)).json.workspace.suspendedAt).toBeNull();
    expect(await served(host)).toBe("site");
    expect((await notices(acme.owner)).join()).toContain("was suspended: Phishing");
    expect((await call(token, "PATCH", `${TENANTS}/acme`, { name: "Acme Ltd", quotas: { liveSites: null, domains: 1 } })).json.workspace).toMatchObject({ name: "Acme Ltd", quotas: { liveSites: 10, domains: 1 } });
    expect((await audited("workspace_suspend")).map(row => row.result)).toEqual(["denied", "denied", "done"]);
  });

  it("lose one site at once, and get it back", async () => {
    const { token } = await server(), acme = await tenant(token, "acme"), host = "acme-shop.sites.example.net";
    await online(acme, host);
    expect((await call(token, "POST", `/api/v1/admin/sites/${acme.site.slug}/suspend`, { reason: "Malware" })).json).toMatchObject({ suspended: true, hosts: [host] });
    expect(await served(host)).toBe("missing");
    expect((await notices(acme.owner)).at(-1)).toContain("taken down: Malware");
    await call(token, "POST", `/api/v1/admin/sites/${acme.site.slug}/restore`);
    expect(await served(host)).toBe("site");
  });

  it("do not reach anything of each other", async () => {
    const { token } = await server(), acme = await tenant(token, "acme"), other = await tenant(token, "other"), domain = "shop.example.dev";
    const acmeDomains = await agent(acme, [], [], ["domains:admin"]), otherDomains = await agent(other, [], [], ["domains:admin"]);
    const { record } = (await call(acmeDomains, "POST", POOL, { domain })).json.domain;
    txt.set(record.name, [record.value]);
    // Somebody else who names the domain first or in between changes nothing for the one who controls it.
    expect((await call(otherDomains, "POST", POOL, { domain })).json.domain.record.value).not.toBe(record.value);
    expect((await call(otherDomains, "POST", `${POOL}/${domain}/verify`)).json.code).toBe("record_not_found");
    expect((await call(acmeDomains, "POST", `${POOL}/${domain}/verify`)).status).toBe(404);
    expect((await call(acmeDomains, "POST", POOL, { domain })).json.domain.record.value).toBe(record.value);
    expect((await call(acmeDomains, "POST", `${POOL}/${domain}/verify`)).json.domain.state).toBe("verified");
    expect((await call(otherDomains, "POST", POOL, { domain })).json.code).toBe("domain_exists");
    expect((await call(otherDomains, "GET", POOL)).json.domains).toEqual([]);
    for (const [method, path] of [["POST", "/verify"], ["DELETE", ""]]) expect((await call(otherDomains, method, `${POOL}/${domain}${path}`)).status).toBe(404);
    for (const [method, path, body] of [["POST", `${POOL}/${domain}/suspend`, { reason: "x" }], ["GET", "/api/v1/admin/sites-policy"], ["GET", `/api/v1/admin/certificates/${domain}`], ["GET", "/api/v1/admin/agent-grants"]] as const) {
      expect((await call(acmeDomains, method, path, body)).status, path).toBe(403);
    }
    expect((await call(acmeDomains, "POST", POOL, { domain: "b.example.dev", trustLocal: true })).status).toBe(403);
    expect((await call(acmeDomains, "POST", POOL, { domain: "b.example.dev", workspace: other.id })).status).toBe(404);
    expect((await call(otherDomains, "GET", `${TENANTS}/acme`)).status).toBe(404);
    expect((await call(otherDomains, "GET", `${TENANTS}/other`)).json.workspace.slug).toBe("other");

    const thief = await agent(other, [other.site.slug], [domain]);
    expect((await bind(thief, other.site, domain)).json.code).toBe("domain_not_verified");
    for (const path of ["/site", "/records", "/site/history", "/site/webhooks"]) expect((await call(thief, "GET", `/api/v1/artifacts/${acme.site.slug}${path}`)).status, path).toBe(404);
    expect((await call(await manager(other.owner), "POST", "/api/v1/me/agent-grants", { name: "x", scopes: ["sites:write"], artifacts: [acme.site.slug] })).status).toBe(404);
    await online(acme, domain);
    expect(await served(domain)).toBe("site");
    // A site that moves to another workspace loses a domain of this one.
    await rbacQuery("UPDATE sites SET tenant_id=$2 WHERE id=$1", [acme.site.id, other.id]);
    expect(await served(domain)).toBe("missing");
  });

  it("have their own address for the app, which shows nothing of the others", async () => {
    const { token } = await server(), acme = await tenant(token, "acme"), other = await tenant(token, "other"), home = "acme.cloud.example.com";
    expect((await at(home, `/api/v1/artifacts/${acme.site.slug}`, acme.owner)).status).toBe(200);
    expect((await at(home, `/api/v1/artifacts/${other.site.slug}`, acme.owner)).status).toBe(404);
    expect((await at("app.example.org", `/api/v1/artifacts/${other.site.slug}`, acme.owner)).status).toBe(200);
    expect((await at("nobody.cloud.example.com", "/api/v1/instance")).status).toBe(404);
    const sites = siteConfig(process.env)!;
    for (const host of ["origin.cloud.example.com", "cloud.example.com", "a.acme.cloud.example.com"]) expect(hostGate(sites, host, "/", "GET")?.status, host).toBe(404);
    expect(hostGate(sites, home, "/", "GET")).toBeNull();
    const workspaces = (await at(home, "/api/v1/workspaces", acme.owner)).json.tenants.map(({ id }: { id: string }) => id);
    expect(workspaces).toEqual([acme.id]);
    const made = await at(home, "/api/v1/artifacts", acme.owner, "POST", { html: "<h1>New</h1>" });
    if (made.status < 300) expect((await rbacQuery("SELECT tenant_id FROM sites WHERE slug=$1", [made.json.slug ?? made.json.site?.slug]))[0]?.tenant_id).toBe(acme.id);
  });

  it("sign in through the one callback that the provider knows", async () => {
    vi.stubEnv("RESLOPE_OIDC_ISSUER", "https://idp.example"); vi.stubEnv("RESLOPE_OIDC_CLIENT_ID", "client"); vi.stubEnv("RESLOPE_OIDC_CLIENT_SECRET", "secret");
    vi.stubGlobal("fetch", async () => Response.json({ issuer: "https://idp.example", jwks_uri: "https://idp.example/keys", authorization_endpoint: "https://idp.example/authorize", token_endpoint: "https://idp.example/token" }));
    const { token } = await server(), sites = siteConfig(process.env)!, home = "acme.cloud.example.com";
    await tenant(token, "acme");
    const go = (url: string) => enterApp(sites, new Request(url, { headers: { host: new URL(url).host } }), startBrowserLogin);
    const begun = await go(`https://${home}/api/auth/login?return_to=/`), asked = new URL(begun.headers.get("location")!), state = asked.searchParams.get("state")!;
    expect(asked.searchParams.get("redirect_uri")).toBe("https://app.example.org" + config.oidcRedirectPath);
    expect(state).toMatch(/~acme$/);
    const back = await go(`https://app.example.org${config.oidcRedirectPath}?code=one&state=${encodeURIComponent(state)}`), on = new URL(back.headers.get("location")!);
    expect([back.status, on.host, on.searchParams.get("code"), on.searchParams.get("state")]).toEqual([303, home, "one", state.slice(0, -5)]);
    expect(begun.headers.get("set-cookie")).toContain(on.searchParams.get("state")!);
    // Only for these callbacks, and only to a name that can be a workspace.
    for (const path of ["/api/v1/instance?state=x~acme", `${config.oidcRedirectPath}?state=x~origin`, `${config.oidcRedirectPath}?state=x~evil.example`]) {
      expect((await enterApp(sites, new Request("https://app.example.org" + path, { headers: { host: "app.example.org" } }), () => new Response("app"))).status, path).toBe(200);
    }
  });
});

describe("quotas", () => {
  it("hold for sites, domains, media and traffic", async () => {
    const { token } = await server(), acme = await tenant(token, "acme", { liveSites: 1, domains: 1, mediaBytes: 10, trafficBytes: 1000 }), host = "one.sites.example.net", second = await siteIn(acme.id, acme.owner);
    await online(acme, host);
    const bot = await agent(acme, [acme.site.slug, second.slug], [host, "two.sites.example.net", "three.sites.example.net"]);
    expect((await bind(bot, second, "two.sites.example.net")).json).toMatchObject({ code: "quota_exceeded", details: { quota: "liveSites", allowed: 1, used: 1 } });
    // Another name for the same site is not another site.
    expect((await bind(bot, acme.site, "three.sites.example.net")).status).toBe(200);
    const domains = await agent(acme, [], [], ["domains:admin"]);
    expect((await call(domains, "POST", POOL, { domain: "a.example.dev" })).status).toBe(200);
    expect((await call(domains, "POST", POOL, { domain: "b.example.dev" })).json.details).toMatchObject({ quota: "domains" });
    expect((await call(bot, "POST", `/api/v1/artifacts/${acme.site.slug}/site/media`, { name: "a.png", content: (await sharp({ create: { width: 30, height: 30, channels: 3, background: "#c33" } }).png().toBuffer()).toString("base64") })).json).toMatchObject({ code: "quota_exceeded", details: { quota: "mediaBytes" } });

    const { json: { version } } = await call(bot, "POST", `/api/v1/artifacts/${acme.site.slug}/site/versions`, { files: { "public/index.html": "<!doctype html><title>Shop</title><h1>Shop</h1>" } });
    expect((await call(bot, "POST", `/api/v1/artifacts/${acme.site.slug}/site/publish`, { version })).status).toBe(200);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const visit = visitor();
    expect((await visit(host + "/")).status).toBe(200);
    await vi.advanceTimersByTimeAsync(6000);
    vi.useRealTimers();
    await vi.waitFor(async () => expect((await call(token, "GET", `${TENANTS}/acme`)).json.workspace.usage.trafficBytes).toBeGreaterThan(10));
    await hostedSiteReader.count({ [host]: [1, 2000], "unknown.example.dev": [1, 5] });
    __resetCertificatesForTests();
    const over = await visitor()(host + "/");
    expect([over.status, Number(over.headers.get("retry-after")) > 0]).toEqual([429, true]);
  });
});

describe("new sites and abuse", () => {
  it("waits for the review of the exact first version, and only the first time", async () => {
    const { token } = await server(), acme = await tenant(token, "acme"), host = "acme-shop.sites.example.net";
    expect((await call(token, "PUT", "/api/v1/admin/cloud-policy", { reviewNewSites: true, quotas: { liveSites: 3 } })).json).toMatchObject({ reviewNewSites: true, quotas: { liveSites: 3 } });
    const bot = await agent(acme, [acme.site.slug], [host]), reviews = `/api/v1/artifacts/${acme.site.slug}/site-reviews`;
    expect((await bind(bot, acme.site, host)).json.code).toBe("review_required");
    await call(bot, "POST", reviews + "/requests", { version: acme.site.version });
    expect((await call(token, "GET", "/api/v1/admin/site-reviews")).json.sites).toMatchObject([{ slug: acme.site.slug, version: acme.site.version, workspace: acme.id }]);
    // The approval of the owner is for the rules of the site, and not for those of the server.
    const approved = await call(await manager(acme.owner), "POST", reviews, { version: acme.site.version, decision: "approve" });
    expect(approved.status, approved.text).toBe(200);
    expect((await bind(bot, acme.site, host)).json.code).toBe("review_required");
    expect((await call(token, "GET", reviews)).json.reviews).toHaveLength(1);
    expect((await call(token, "POST", reviews, { version: acme.site.version, decision: "approve" })).status).toBe(200);
    expect((await bind(bot, acme.site, host)).status).toBe(200);
    expect((await call(token, "GET", reviews)).status).toBe(404);
    expect((await call(token, "GET", "/api/v1/admin/site-reviews")).json.sites).toEqual([]);
  });

  it("does not let the administrator read or approve anything else", async () => {
    const { token } = await server(), acme = await tenant(token, "acme"), reviews = `/api/v1/artifacts/${acme.site.slug}/site-reviews`;
    expect((await call(token, "GET", reviews)).status).toBe(403);
    expect((await call(token, "POST", reviews, { version: acme.site.version, decision: "approve" })).status).toBe(403);
    expect((await call(token, "GET", `/api/v1/artifacts/${acme.site.slug}/site/files`)).status).toBe(403);
  });

  it("takes reports from anybody, and only administrators read them", async () => {
    const { admin, token } = await server(), acme = await tenant(token, "acme"), host = "acme-shop.sites.example.net", path = "/api/v1/abuse-reports";
    await online(acme, host);
    expect((await call(null, "GET", path)).json).toEqual({ endpoint: "https://app.example.org/api/v1/abuse-reports", email: "abuse@example.org" });
    const { report } = (await call(null, "POST", path, { address: `https://${host}/login`, reason: "It asks for my bank details", contact: "me@example.edu" })).json;
    expect((await call(null, "POST", path, { address: "https://elsewhere.example.edu/", reason: "x" })).json.code).toBe("unknown_address");
    expect((await call(null, "POST", path, { address: `https://app.example.org/s/${acme.site.slug}`, reason: "x" })).status).toBe(200);
    for (const by of [null, acme.owner]) expect((await call(by, "GET", "/api/v1/admin/abuse-reports")).status).not.toBe(200);
    expect((await call(token, "GET", "/api/v1/admin/abuse-reports?state=open")).json.reports).toHaveLength(2);
    expect((await call(token, "GET", "/api/v1/admin/abuse-reports")).json.reports.find((one: { id: string }) => one.id === report)).toMatchObject({ host, artifact: acme.site.slug, workspace: acme.id, contact: "me@example.edu" });
    expect((await notices(admin)).join()).toContain(`New report of abuse for ${host}`);
    expect((await call(token, "POST", `/api/v1/admin/abuse-reports/${report}/close`, { decision: "Suspended" })).json.report).toMatchObject({ decision: "Suspended", closedAt: expect.any(Number) });
    expect((await call(token, "POST", `/api/v1/admin/abuse-reports/${report}/close`, { decision: "Again" })).json.code).toBe("report_closed");
    vi.stubEnv("RESLOPE_RATE_LIMIT", "on");
    for (let i = 0; i < 5; i++) await call(null, "POST", path, { address: `https://${host}/`, reason: "x" });
    expect((await call(null, "POST", path, { address: `https://${host}/`, reason: "x" })).status).toBe(429);
  });

  it("asks a reputation service before a host name goes online and later", async () => {
    vi.stubEnv("RESLOPE_REPUTATION_URL", "https://reputation.example/v4/threatMatches:find"); vi.stubEnv("RESLOPE_REPUTATION_KEY", "key");
    const { token } = await server(), acme = await tenant(token, "acme"), host = "acme-shop.sites.example.net", bad = new Set([host]), asked: string[] = [];
    __setReputationForTests(async (url, init) => { asked.push(url); return Response.json({ matches: JSON.parse(String(init.body)).threatInfo.threatEntries.filter((one: { url: string }) => bad.has(new URL(one.url).hostname)).map((threat: object) => ({ threatType: "SOCIAL_ENGINEERING", threat })) }); });
    const bot = await agent(acme, [acme.site.slug], [host]);
    expect((await bind(bot, acme.site, host)).json.code).toBe("reputation_refused");
    bad.clear();
    expect((await bind(bot, acme.site, host)).status).toBe(200);
    bad.add(host);
    await recheckReputation(); await recheckReputation();
    expect((await call(token, "GET", "/api/v1/admin/abuse-reports")).json.reports).toMatchObject([{ host, contact: "reputation service", reason: expect.stringContaining("SOCIAL_ENGINEERING") }]);
    expect(await served(host)).toBe("site");
    expect(asked[0]).toContain("key=key");
    // A service that is down keeps nobody from publishing.
    __setReputationForTests(async () => { throw new Error("down"); });
    expect((await call(bot, "POST", `/api/v1/artifacts/${acme.site.slug}/hosts/${host}/enable`, { version: acme.site.version })).status).toBe(200);
  });
});

it("holds a page on the share domain to the same rules as a site", async () => {
  vi.stubEnv("RESLOPE_PUBLIC_SHARE_DOMAIN", "shares.example.edu");
  __setShareCertificateForTests({ issuer: "Test", names: ["*.shares.example.edu"], validFrom: new Date(0).toISOString(), validUntil: new Date(Date.now() + 86_400_000).toISOString(), trusted: true });
  const { token } = await server(), acme = await tenant(token, "acme", { trafficBytes: 1000 }), bot = await agent(acme, [acme.site.slug], []);
  const open = () => call(bot, "POST", `/api/v1/artifacts/${acme.site.slug}/public-shares`, { version: acme.site.version }), policy = (reviewNewSites: boolean) => call(token, "PUT", "/api/v1/admin/cloud-policy", { reviewNewSites });
  await policy(true);
  expect((await open()).json.code).toBe("review_required");
  await policy(false);
  const host = (await open()).json.share.hostname as string, get = async () => (await visitor()(host + "/")).status;
  expect(await get()).toBe(200);
  await call(token, "POST", `${TENANTS}/acme/suspend`, { reason: "Phishing" });
  expect(await get()).toBe(404);
  await call(token, "POST", `${TENANTS}/acme/restore`);
  expect((await call(null, "POST", "/api/v1/abuse-reports", { address: `https://${host}/`, reason: "x" })).status).toBe(200);
  await hostedSiteReader.count({ [host]: [1, 2000] });
  __resetCertificatesForTests();
  expect(await get()).toBe(429);
  __setShareCertificateForTests(undefined);
});
