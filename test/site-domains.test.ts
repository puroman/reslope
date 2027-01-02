import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internalSites } from "../apps/api/src/http/internal-sites";
import { endSameSite, recheckDomains } from "@/lib/application/hosted-sites/upkeep";
import { config } from "@/lib/config";
import { rbacQuery } from "@/lib/db";
import { draftPreviews } from "@/lib/application/hosted-sites/previews";
import { __resetCertificatesForTests, hostedSiteReader } from "@/lib/hosted-site-reader";
import { __setSiteDnsForTests } from "@/lib/site-dns";
import { account, artifact, audited, call, grant, manager, notices, sitesOff, sitesOn, type Account } from "./fixtures/sites-api";

const txt = new Map<string, string[]>(), addresses = new Map<string, string[]>();
let down = false;
beforeEach(() => {
  sitesOn();
  __setSiteDnsForTests({ txt: async name => { if (down) throw new Error("SERVFAIL"); return txt.get(name) ?? []; }, addresses: async name => addresses.get(name) ?? [] });
  addresses.set("app.example.org", ["203.0.113.5"]);
});
afterEach(async () => {
  txt.clear(); addresses.clear(); down = false;
  __setSiteDnsForTests(null);
  __resetCertificatesForTests();
  vi.useRealTimers();
  await sitesOff();
});
const POOL = "/api/v1/admin/domains", HOUR = 3_600_000;

/** An administrator of the server with an agent token that has every admin option. */
async function server(options: Record<string, boolean> = { unlockHostnameReuse: true, trustLocal: true, configurePolicy: true }) {
  const admin = await account("admin");
  vi.stubEnv("RESLOPE_ADMIN_EMAILS", admin.email);
  return { admin, token: (await grant(await manager(admin), { scopes: ["domains:admin"], adminOptions: options })).token };
}
const local = async (token: string, domain: string, more = {}) => expect((await call(token, "POST", POOL, { domain, trustLocal: true, ...more })).status).toBe(200);
const agent = async (owner: Account, slugs: string[], hostnames: string[], scopes = ["sites:bind", "sites:unsandbox"]) => (await grant(await manager(owner), { scopes, artifacts: slugs, hostnames })).token;
const hosts = (slug: string, more = "") => `/api/v1/artifacts/${slug}/hosts${more}`;
const served = (host: string) => hostedSiteReader.state(host);

describe("the pool of domains", () => {
  it("trusts a domain after its TXT record is there, without its traffic", async () => {
    const { admin, token } = await server(), added = (await call(token, "POST", POOL, { domain: "Example.dev", includeSubdomains: true })).json.domain;
    expect(added).toMatchObject({ domain: "example.dev", state: "pending", record: { type: "TXT", name: "_reslope-verify.example.dev" } });
    expect((await call(token, "POST", `${POOL}/example.dev/verify`)).json).toMatchObject({ code: "record_not_found", details: { record: added.record } });
    txt.set(added.record.name, ["other", added.record.value]);
    expect((await call(token, "POST", `${POOL}/example.dev/verify`)).json.domain.state).toBe("verified");
    expect((await call(token, "POST", POOL, { domain: "example.dev" })).json.code).toBe("domain_exists");
    expect((await call(admin, "GET", POOL)).json.domains).toMatchObject([{ domain: "example.dev", hosts: [] }]);
    expect((await notices(admin)).at(-1)).toContain("example.dev is verified");
    expect((await audited("domain_verify")).at(-1)).toMatchObject({ result: "done", target: "example.dev" });
  });

  it("belongs to administrators, and each dangerous part needs its own option", async () => {
    vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator-token-for-tests-0123456789");
    const { token } = await server({}), owner = await account();
    for (const by of [owner, await agent(owner, [], []), "operator-token-for-tests-0123456789"]) expect((await call(by, "POST", POOL, { domain: "example.dev" })).status).toBe(403);
    expect((await call(token, "POST", POOL, { domain: "example.dev", trustLocal: true })).json.details).toMatchObject({ option: "trustLocal" });
    expect((await call(token, "PUT", "/api/v1/admin/sites-policy", { sameSite: "allow", acknowledgeSameSite: true })).json.details).toMatchObject({ option: "configurePolicy" });
  });

  it("refuses what could reach the app, its shares or a public suffix", async () => {
    vi.stubEnv("RESLOPE_PUBLIC_SHARE_DOMAIN", "shares.example.net");
    const { token } = await server();
    for (const [domain, code] of Object.entries({ "app.example.org": "reserved_hostname", "other.example.net": "reserved_hostname", "co.uk": "invalid_domain", "*.github.io": "invalid_domain", "a b": "invalid_domain", "news.example.org": "same_site_denied", "*.example.org": "same_site_denied" })) {
      expect((await call(token, "POST", POOL, { domain })).json.code, domain).toBe(code);
    }
  });

  it("warns at the first missing record, and suspends after three", async () => {
    const { admin, token } = await server(), owner = await account(), site = await artifact(owner), { record } = (await call(token, "POST", POOL, { domain: "www.example.dev" })).json.domain;
    txt.set(record.name, [record.value]);
    await call(token, "POST", `${POOL}/www.example.dev/verify`);
    const bot = await agent(owner, [site.slug], ["www.example.dev"]);
    expect((await call(bot, "POST", hosts(site.slug), { hostname: "www.example.dev", enable: site.version })).status).toBe(200);
    let now = Date.now();
    down = true;
    for (let i = 0; i < 4; i++) await recheckDomains(now += 7 * HOUR);
    expect((await served("www.example.dev")).kind).toBe("site");
    down = false; txt.clear();
    await recheckDomains(now += 7 * HOUR);
    expect((await notices(admin)).at(-1)).toContain("After two more failed checks");
    await recheckDomains(now += 7 * HOUR);
    expect((await served("www.example.dev")).kind).toBe("site");
    await recheckDomains(now += 7 * HOUR);
    expect((await served("www.example.dev")).kind).toBe("missing");
    expect(await hostedSiteReader.allowCertificate("www.example.dev")).toBe(false);
    expect((await notices(owner)).at(-1)).toContain("offline until you restore");
    expect((await call(bot, "GET", "/api/v1/me/sites")).json.sites[0].hosts[0]).toMatchObject({ serving: false, offlineBecause: ["domain_not_verified"] });
    txt.set(record.name, [record.value]);
    await recheckDomains(now += 7 * HOUR);
    expect((await served("www.example.dev")).kind).toBe("missing");
    expect((await call(token, "POST", `${POOL}/www.example.dev/restore`)).json.domain.state).toBe("verified");
    expect((await served("www.example.dev")).kind).toBe("site");
  });
});

describe("binding", () => {
  it("is the owner's, and switching on names the exact official version", async () => {
    const { token } = await server(), owner = await account(), site = await artifact(owner), host = "www.example.dev", path = hosts(site.slug, "/" + host);
    await local(token, "example.dev", { includeSubdomains: true });
    const binds = await agent(owner, [site.slug], [host], ["sites:bind"]), full = await agent(owner, [site.slug], [host]);
    expect((await call(binds, "POST", hosts(site.slug), { hostname: "else.example.dev" })).json.code).toBe("hostname_not_granted");
    expect((await call(binds, "POST", hosts(site.slug), { hostname: host, enable: site.version })).json.code).toBe("insufficient_scope");
    expect((await call(binds, "GET", "/api/v1/me/sites")).json.sites).toEqual([]);
    expect((await call(binds, "POST", hosts(site.slug), { hostname: host })).json.host).toMatchObject({ state: "off", canonical: true, serving: false, offlineBecause: ["switched_off"] });
    expect((await call(binds, "POST", path + "/enable", { version: site.version })).status).toBe(403);
    expect((await call(full, "POST", path + "/enable", { version: "another" })).json).toMatchObject({ code: "version_mismatch", details: { officialVersion: site.version } });
    addresses.set(host, ["203.0.113.5"]);
    expect((await call(full, "POST", path + "/enable", { version: site.version })).json.host).toMatchObject({ state: "on", serving: true, live: true, offlineBecause: [] });
    expect(await served(host)).toMatchObject({ kind: "site", version: site.version, canonical: host, generation: expect.stringMatching(/^1\.\d+$/) });
    expect((await notices(owner)).at(-1)).toContain("https://www.example.dev/");
    expect((await call(full, "POST", path + "/disable")).json.host.state).toBe("off");
    expect(await served(host)).toEqual({ kind: "missing", clear: true });
  });

  it("lets an administrator prepare, stop and unbind, but never switch on", async () => {
    const { admin, token } = await server(), owner = await account(), site = await artifact(owner), host = "www.example.dev", path = hosts(site.slug, "/" + host);
    await local(token, host);
    expect((await call(token, "POST", hosts(site.slug), { hostname: host, enable: site.version })).json.code).toBe("owner_required");
    expect((await call(token, "POST", hosts(site.slug), { hostname: host })).json.host).toMatchObject({ state: "pending", offlineBecause: ["waiting_for_owner"] });
    for (const by of [token, admin]) expect([403, 404]).toContain((await call(by, "POST", path + "/enable", { version: site.version })).status);
    expect((await call(owner, "POST", path + "/enable", { version: site.version })).status).toBe(200);
    expect((await call(token, "POST", path + "/disable")).status).toBe(200);
    expect((await notices(owner)).at(-1)).toContain("An administrator switched it off");
    expect((await call(token, "DELETE", path)).json).toMatchObject({ unbound: true });
  });

  it("keeps a host name for one artifact, and its past from the next", async () => {
    const { token } = await server(), owner = await account(), other = await account(), first = await artifact(owner), second = await artifact(other), host = "www.example.dev";
    await local(token, host);
    await call(owner, "POST", hosts(first.slug), { hostname: host, enable: first.version });
    const taken = await call(other, "POST", hosts(second.slug), { hostname: host });
    expect([taken.status, taken.json.code, taken.text.includes(first.slug)]).toEqual([409, "hostname_taken", false]);
    await call(owner, "DELETE", hosts(first.slug, "/" + host));
    expect(await served(host)).toEqual({ kind: "missing", clear: true });
    expect((await call(other, "POST", hosts(second.slug), { hostname: host })).json.code).toBe("hostname_reused");
    const unlock = `${POOL}/hostnames/${host}/unlock-reuse`;
    expect((await call(token, "POST", unlock, { artifact: second.slug })).status).toBe(400);
    expect((await call(token, "POST", unlock, { artifact: second.slug, reason: "Moved to the new team" })).json.warnings[0]).toContain("Browsers that visited");
    expect((await notices(owner)).at(-1)).toContain("Moved to the new team");
    expect((await call(owner, "POST", hosts(first.slug), { hostname: host })).status).toBe(200);
    await call(owner, "DELETE", hosts(first.slug, "/" + host));
    expect((await call(other, "POST", hosts(second.slug), { hostname: host, enable: second.version })).status).toBe(200);
    expect(await served(host)).toMatchObject({ kind: "site", clear: true });
    await call(other, "DELETE", hosts(second.slug, "/" + host));
    expect((await call(owner, "POST", hosts(first.slug), { hostname: host })).json.code).toBe("hostname_reused");
  });

  it("sends www and an old address to the main one, and hides a staging address", async () => {
    const { token } = await server(), owner = await account(), site = await artifact(owner);
    await local(token, "example.dev", { includeSubdomains: true });
    for (const [hostname, more] of [["example.dev", {}], ["www.example.dev", {}], ["staging.example.dev", { staging: true }]] as const) await call(owner, "POST", hosts(site.slug), { hostname, enable: site.version, ...more });
    expect(await served("www.example.dev")).toEqual({ kind: "redirect", to: "example.dev" });
    expect(await served("staging.example.dev")).toMatchObject({ kind: "site", staging: true, canonical: "example.dev" });
    await call(owner, "PATCH", hosts(site.slug, "/www.example.dev"), { canonical: true });
    expect(await served("example.dev")).toEqual({ kind: "redirect", to: "www.example.dev" });
    const left = await call(owner, "DELETE", hosts(site.slug, "/example.dev"), { redirect: true, redirectDays: 1 });
    expect(left.json.redirectUntil).toBeGreaterThan(Date.now());
    expect(await served("example.dev")).toEqual({ kind: "redirect", to: "www.example.dev" });
    expect(await hostedSiteReader.allowCertificate("example.dev")).toBe(true);
    await rbacQuery("UPDATE sites SET visibility='private' WHERE id=$1", [site.id]);
    expect((await served("example.dev")).kind).toBe("missing");
    await rbacQuery("UPDATE sites SET visibility='public' WHERE id=$1", [site.id]);
    expect((await hostedSiteReader.state("example.dev", Date.now() + 25 * HOUR)).kind).toBe("missing");
  });

  it("offers default host names on a domain of their own", async () => {
    vi.stubEnv("RESLOPE_SITES_DEFAULT_DOMAIN", "pages.example.com");
    const owner = await account(), site = await artifact(owner), bot = await agent(owner, [site.slug], ["mine.pages.example.com", "admin.pages.example.com"]);
    expect((await call(bot, "GET", "/api/v1/me/sites/domains")).json).toMatchObject({ domains: [{ domain: "*.pages.example.com", includeSubdomains: false, isDefault: true }] });
    expect((await call(bot, "POST", hosts(site.slug), { hostname: "admin.pages.example.com" })).json.code).toBe("reserved_hostname");
    expect((await call(bot, "POST", hosts(site.slug), { hostname: "mine.pages.example.com", enable: site.version })).json.host.state).toBe("on");
  });

  it("gives the most exact domain the decision, also for another workspace", async () => {
    const { token } = await server(), owner = await account(), site = await artifact(owner);
    await rbacQuery("INSERT INTO tenants(id,slug,name) VALUES('tnt_other','other','Other')");
    await local(token, "example.dev", { includeSubdomains: true });
    await local(token, "*.team.example.dev", { workspace: "tnt_other" });
    expect((await call(owner, "POST", hosts(site.slug), { hostname: "a.team.example.dev" })).json.code).toBe("domain_not_verified");
    expect((await call(owner, "POST", hosts(site.slug), { hostname: "team.example.dev" })).status).toBe(200);
  });
});

describe("host names on the domain of the app", () => {
  const allow = (token: string, more = {}) => call(token, "PUT", "/api/v1/admin/sites-policy", { sameSite: "allow", ...more });
  it("need a single account and an acknowledgement at each step", async () => {
    const { admin, token } = await server(), site = await artifact(admin), host = "news.example.org";
    expect((await allow(token)).json.code).toBe("acknowledgement_required");
    expect((await allow(token, { acknowledgeSameSite: true })).json).toMatchObject({ sameSite: "allow", warnings: [expect.stringContaining("registrable domain")] });
    expect((await call(token, "POST", POOL, { domain: host, trustLocal: true })).json.code).toBe("acknowledgement_required");
    await local(token, host, { acknowledgeSameSite: true });
    const bound = await call(admin, "POST", hosts(site.slug), { hostname: host, enable: site.version, acknowledgeSameSite: true });
    expect(bound.json.warnings).toHaveLength(1);
    expect((await served(host)).kind).toBe("site");
    expect((await audited("host_bind")).at(-1)!.after_state).toContain("acknowledgedSameSite");

    await account("second");
    expect((await call(admin, "POST", hosts(site.slug), { hostname: "other.example.org", acknowledgeSameSite: true })).json.code).toBe("same_site_denied");
    const { json: policy } = await call(token, "GET", "/api/v1/admin/sites-policy");
    expect(policy).toMatchObject({ sameSiteInForce: false, sameSiteHosts: [host] });
    expect(policy.graceUntil - Date.now()).toBeGreaterThan(29 * 24 * HOUR);
    expect((await served(host)).kind).toBe("site");
    const later = policy.graceUntil + 1;
    expect((await hostedSiteReader.state(host, later)).kind).toBe("missing");
    await endSameSite(later);
    expect((await call(admin, "GET", "/api/v1/me/sites")).json.sites[0].hosts[0].state).toBe("suspended");
  });

  it("are refused where several people already sign in, whatever the environment says", async () => {
    vi.stubEnv("RESLOPE_SITES_SAME_SITE", "allow");
    const { token } = await server();
    await account();
    expect((await allow(token, { acknowledgeSameSite: true })).json.code).toBe("same_site_denied");
    expect((await call(token, "POST", POOL, { domain: "news.example.org", acknowledgeSameSite: true })).json.code).toBe("same_site_denied");
  });
});

it("serves only files of the version that the host name shows now", async () => {
  const owner = await account(), { token } = await server(), site = await artifact(owner), host = "www.example.dev";
  await local(token, host);
  await call(owner, "POST", hosts(site.slug), { hostname: host, enable: site.version });
  const ask = (path: string) => internalSites(config.hostedSites!, "internal", "ask", hostedSiteReader, draftPreviews)(new Request("http://api:4302/internal/sites/" + path, { headers: { "x-reslope-internal": "internal" } }));
  expect((await ask(`file?host=${host}&version=${site.version}&path=index.html`)).status).toBe(200);
  expect((await ask(`file?host=${host}&version=other&path=index.html`)).status).toBe(404);
  await rbacQuery("UPDATE sites SET official_revision=2 WHERE id=$1", [site.id]);
  expect((await ask(`file?host=${host}&version=${site.version}&path=index.html`)).status).toBe(404);
  expect((await call(owner, "GET", "/api/v1/me/sites")).json.sites[0].hosts[0].offlineBecause).toEqual(["official_version_not_approved"]);
});
