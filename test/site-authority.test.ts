import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { importDue } from "@/lib/application/hosted-sites/imports";
import { recheckDomains } from "@/lib/application/hosted-sites/upkeep";
import { sendDue } from "@/lib/application/hosted-sites/webhooks";
import { sha256hex } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import { insertOauthTokens } from "@/lib/db-accounts";
import { __resetCertificatesForTests, hostedSiteReader } from "@/lib/hosted-site-reader";
import { createId } from "@/lib/metadata-model";
import { __setSafeFetchTransportForTests } from "@/lib/safe-fetch";
import { __setSiteDnsForTests } from "@/lib/site-dns";
import { runDue } from "@/lib/site-records";
import { createSite } from "@/lib/sites";
import { account, AGENT_SCOPES, artifact, audited, call, grant, liveSite, manager, origin, sitesOff, sitesOn, verified } from "./fixtures/sites-api";

// Ways around the rules that a security review found. Each of them has to stay closed.
const txt = new Map<string, string[]>();
function on(env = {}) {
  sitesOn(env);
  __setSiteDnsForTests({ txt: async name => txt.get(name) ?? [], addresses: async () => [] });
}
beforeEach(() => on());
afterEach(async () => { txt.clear(); __setSiteDnsForTests(null); __setSafeFetchTransportForTests(null); __resetCertificatesForTests(); await sitesOff(); });

const rules = JSON.stringify({ schemaVersion: 1, site: { locales: { default: "en", others: ["de"] } }, collections: { posts: { public: true, publicFields: ["slug", "title"], fields: { slug: { type: "slug", required: true }, title: { type: "string", required: true } } } },
  routes: [{ path: "/blog/:slug", template: "t/post.html", collection: "posts", lookup: "slug" }] });
const files = (home = "<h1>Home</h1>") => ({ "reslope.site.json": rules, "public/index.html": home, "t/post.html": "<h1>{{ record.title }}</h1>" });
const code = ({ status, json }: { status: number; json: any }) => `${status} ${json?.code ?? ""}`.trim();
const POOL = "/api/v1/admin/domains";
const state = async (host: string) => { __resetCertificatesForTests(); return (await hostedSiteReader.state(host)).kind; };
async function administrator(scopes = ["domains:admin"], adminOptions = {}) {
  const admin = await account("admin"); vi.stubEnv("RESLOPE_ADMIN_EMAILS", admin.email);
  return { admin, token: (await grant(await manager(admin), { scopes, adminOptions })).token };
}

describe("a suspended domain", () => {
  it("takes every name below it offline, also one with an entry of its own", async () => {
    const owner = await account(), { token } = await administrator(["domains:admin"], { trustLocal: true }), site = await artifact(owner), at = `/api/v1/artifacts/${site.slug}/hosts`;
    for (const domain of ["other.dev", "*.other.dev", "www.other.dev", "a.b.other.dev", "another.dev"]) expect(code(await call(token, "POST", POOL, { domain, trustLocal: true }))).toBe("200");
    const hosts = ["www.other.dev", "a.b.other.dev", "another.dev"], bot = (await grant(await manager(owner), { scopes: ["sites:bind", "sites:unsandbox"], artifacts: [site.slug], hostnames: hosts })).token;
    for (const hostname of hosts) expect(code(await call(bot, "POST", at, { hostname, enable: site.version }))).toBe("200");
    const states = () => Promise.all(hosts.map(state));
    await call(token, "POST", `${POOL}/*.other.dev/suspend`, { reason: "abuse" });
    expect(await states()).toEqual(["missing", "site", "site"]);
    await call(token, "POST", `${POOL}/*.other.dev/restore`);
    await call(token, "POST", `${POOL}/other.dev/suspend`, { reason: "abuse" });
    expect(await states()).toEqual(["missing", "missing", "site"]);
    await call(bot, "POST", at + "/www.other.dev/disable", {});
    expect(code(await call(bot, "POST", at + "/www.other.dev/enable", { version: site.version }))).toBe("409 domain_not_verified");
    expect((await call(token, "POST", `${POOL}/other.dev/restore`, { autoRestore: true })).json.domain).toMatchObject({ state: "verified", autoRestore: true });
    expect(code(await call(bot, "POST", at + "/www.other.dev/enable", { version: site.version }))).toBe("200");
    expect(await states()).toEqual(["site", "redirect", "redirect"]);
  });
  it("is not served through a wider or a narrower one", async () => {
    const owner = await account(), { token } = await administrator(["domains:admin"], { trustLocal: true }), site = await artifact(owner), at = `/api/v1/artifacts/${site.slug}/hosts`;
    for (const [domain, includeSubdomains] of [["other.dev", true], ["blog.other.dev", false]] as const) expect(code(await call(token, "POST", POOL, { domain, includeSubdomains, trustLocal: true }))).toBe("200");
    const bot = (await grant(await manager(owner), { scopes: ["sites:bind", "sites:unsandbox"], artifacts: [site.slug], hostnames: ["blog.other.dev"] })).token, bind = () => call(bot, "POST", at, { hostname: "blog.other.dev", enable: site.version });
    expect(code(await bind())).toBe("200");
    expect(code(await call(token, "POST", `${POOL}/blog.other.dev/suspend`, { reason: "abuse" }))).toBe("200");
    expect(code(await call(bot, "DELETE", at + "/blog.other.dev", {}))).toBe("200");
    expect(code(await bind())).toBe("409 domain_not_verified");
    await call(token, "POST", `${POOL}/blog.other.dev/restore`);
    await call(token, "POST", `${POOL}/other.dev/suspend`, { reason: "abuse" });
    expect(code(await bind())).toBe("409 domain_not_verified");
  });
  it("does not come back by itself after a person suspended it", async () => {
    const { token } = await administrator(), { domain } = (await call(token, "POST", POOL, { domain: "other.dev", autoRestore: true })).json;
    txt.set(domain.record.name, [domain.record.value]);
    await call(token, "POST", `${POOL}/other.dev/verify`);
    await call(token, "POST", `${POOL}/other.dev/suspend`, { reason: "phishing" });
    await recheckDomains(Date.now() + 7 * 3_600_000);
    expect((await call(token, "GET", POOL)).json.domains).toMatchObject([{ state: "suspended" }]);
  });
});

it("a writer changes the language links of visitors only with a publication", async () => {
  const site = await liveSite(await account(), files()), at = site.at + "/records/posts";
  for (const [id, more] of [["one", {}], ["two", {}], ["eins", { locale: "de", translationOf: "one" }]] as const) await site.ask("POST", at, { id, data: { slug: id, title: id }, publish: true, ...more });
  const { token } = await grant(site.managing, { scopes: ["sites:write"], artifacts: [site.slug] });
  const links = async () => (await hostedSiteReader.records(site.host, site.version, { collection: "posts", slug: "eins", locale: "de", limit: 1, offset: 0 }))!.items[0].translations.map(one => one.slug);
  expect(await links()).toEqual(["one", "eins"]);
  const saved = await call(token, "PATCH", at + "/eins", { data: {}, translationOf: "two" });
  expect(saved.json.record).toMatchObject({ translationOf: "two", changed: true });
  expect(await links()).toEqual(["one", "eins"]);
  expect((await site.ask("GET", `${site.at}/site-reviews/compare?collection=posts&record=eins&revision=${saved.json.record.revision.id}`)).changed).toEqual([{ field: "translationOf", live: "one", proposed: "two" }]);
  await site.ask("POST", at + "/eins/publish", { revision: saved.json.record.revision.id });
  expect(await links()).toEqual(["two", "eins"]);
  // Another one can have taken the place meanwhile.
  await site.ask("POST", at, { id: "uno", data: { slug: "uno", title: "uno" }, locale: "de", translationOf: "one", publish: true });
  const back = (await site.ask("GET", at + "/eins/revisions")).revisions.at(-1).id;
  expect(code(await call(site.token, "POST", at + "/eins/publish", { revision: back }))).toBe("409 translation_exists");
});

it("each publication counts, also one with a time", async () => {
  const site = await liveSite(await account(), files()), { token } = await grant(site.managing, { scopes: ["sites:write", "sites:publish"], artifacts: [site.slug], hostnames: [site.host], limits: { publishesPerHour: 1 } });
  const save = (id: string, more: object) => call(token, "POST", site.at + "/records/posts", { id, data: { slug: id, title: id }, ...more });
  expect(code(await save("a", { publishAt: "2020-01-01T00:00:00Z" }))).toBe("200");
  for (const more of [{ publishAt: "2020-01-01T00:00:00Z" }, { publishAt: new Date(Date.now() + 60_000).toISOString() }, { publish: true }]) expect(code(await save("b", more))).toBe("429 limit_reached");
  expect(code(await save("b", {}))).toBe("200");
});

describe("an approval", () => {
  it("is also one of the words in a picture", async () => {
    const site = await liveSite(await account(), files()), svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>', { media } = await site.ask("POST", site.at + "/site/media", { content: Buffer.from(svg).toString("base64"), name: "a.svg", alt: "Words" });
    expect(code(await call(site.token, "PATCH", `${site.at}/site/media/${media.id}`, { alt: "Better words" }))).toBe("200");
    await call(site.managing, "PUT", site.at + "/site-policy", { require_review: true });
    expect(code(await call(site.token, "PATCH", `${site.at}/site/media/${media.id}`, { alt: "Other words" }))).toBe("409 review_required");
  });
  it("of a revision does not cover the translation that a later draft names", async () => {
    const site = await liveSite(await account(), files()), at = site.at + "/records/posts";
    for (const [id, more] of [["one", {}], ["two", {}], ["eins", { locale: "de", translationOf: "one" }]] as const) await site.ask("POST", at, { id, data: { slug: id, title: id }, publish: true, ...more });
    const first = (await site.ask("GET", at + "/eins/revisions")).revisions[0].id;
    await call(site.managing, "PUT", site.at + "/site-policy", { require_review: true });
    await call(site.managing, "POST", site.at + "/site-reviews", { collection: "posts", record: "eins", revision: first, decision: "approve" });
    await call(site.token, "PATCH", at + "/eins", { data: {}, translationOf: "two" });
    expect(code(await call(site.token, "POST", at + "/eins/rollback", { revision: first }))).toBe("200");
    expect((await site.ask("GET", at + "/two")).record.translations ?? []).toEqual([]);
    const shown = (await hostedSiteReader.records(site.host, site.version, { collection: "posts", slug: "eins", locale: "de", limit: 1, offset: 0 }))!.items[0];
    expect(shown.translations.map(one => one.slug)).toEqual(["one", "eins"]);
  });
  it("is asked for by default when an older artifact goes online", async () => {
    const owner = await account(), { token } = await administrator(["domains:admin"], { configurePolicy: true }), site = await artifact(owner), at = `/api/v1/artifacts/${site.slug}`;
    await verified("www.other.dev");
    const mine = await manager(owner), bot = (await grant(mine, { scopes: ["sites:bind", "sites:unsandbox"], artifacts: [site.slug], hostnames: ["www.other.dev"] })).token;
    await call(token, "PUT", "/api/v1/admin/sites-policy", { requireReviewByDefault: true });
    expect(code(await call(bot, "POST", at + "/hosts", { hostname: "www.other.dev", enable: site.version }))).toBe("403 review_required");
    await call(mine, "PUT", at + "/site-policy", { require_review: false });
    expect(code(await call(bot, "POST", at + "/hosts", { hostname: "www.other.dev", enable: site.version }))).toBe("200");
  });
  it("is needed by everybody but the owner to bring something back", async () => {
    const owner = await account(), site = await liveSite(owner, files()), { admin } = await administrator(), theirs = await manager(admin), bot = await grant(theirs, { scopes: ["sites:publish"], artifacts: [site.slug], hostnames: [site.host] });
    const { version } = await site.ask("POST", site.at + "/site/versions", { files: files("<h1>Two</h1>") });
    expect(code(await call(bot.token, "POST", site.at + "/site/publish", { version }))).toBe("200");
    await call(site.managing, "PUT", site.at + "/site-policy", { require_review: true });
    await call(site.managing, "POST", site.at + "/site-reviews", { version: site.version, decision: "reject" });
    expect((await call(theirs, "POST", `/api/v1/me/agent-grants/${bot.grant.id}/revoke-and-recover`, { apply: true })).json.changes).toMatchObject([{ change: "unpublish_site", after: null }]);
    expect(await state(site.host)).toBe("missing");
  });
});

it("a host name redirects only after somebody with the right has shown it to visitors", async () => {
  const owner = await account(), site = await liveSite(owner, files()), at = site.at + "/hosts";
  await verified("*.other.dev");
  const { token } = await grant(site.managing, { scopes: ["sites:bind"], artifacts: [site.slug], hostnames: ["a.other.dev", site.host] });
  await call(token, "POST", at, { hostname: "a.other.dev" });
  expect(code(await call(token, "DELETE", at + "/a.other.dev", { redirect: true }))).toBe("403 insufficient_scope");
  const { token: admin } = await administrator();
  expect(code(await call(admin, "DELETE", at + "/a.other.dev", { redirect: true }))).toBe("403 owner_required");
  expect(await state("a.other.dev")).toBe("missing");
  expect(code(await call(admin, "DELETE", at + "/a.other.dev", {}))).toBe("200");
});
it("a new owner gets no redirects of the earlier one", async () => {
  const owner = await account(), other = await account(), site = await liveSite(owner, files());
  await rbacQuery("INSERT INTO tenant_members(tenant_id,user_id) VALUES('init',$1) ON CONFLICT DO NOTHING", [other.id]);
  await verified("old.other.dev");
  const { token } = await grant(site.managing, { scopes: AGENT_SCOPES, artifacts: [site.slug], hostnames: [site.host, "old.other.dev"] });
  await call(token, "POST", site.at + "/hosts", { hostname: "old.other.dev", enable: site.version });
  expect(code(await call(token, "DELETE", site.at + "/hosts/old.other.dev", { redirect: true }))).toBe("200");
  expect(await state("old.other.dev")).toBe("redirect");
  expect(code(await call(owner, "POST", site.at + "/ownership", { email: other.email }))).toBe("200");
  await call(other, "POST", `${site.at}/hosts/${site.host}/enable`, { version: site.version });
  expect([await state(site.host), await state("old.other.dev")]).toEqual(["site", "missing"]);
});

describe("an app that is disconnected", () => {
  async function app(owner: Awaited<ReturnType<typeof account>>, site: Awaited<ReturnType<typeof liveSite>>) {
    const secret = "aho_" + createId("x"), refresh = "ahr_" + createId("x"), now = Date.now(), until = now + 3_600_000, connection = createId("grant");
    const common = { grantId: connection, userId: owner.id, clientId: "https://notes.example.org/app.json", clientName: "Notes", scope: "artifacts:read artifacts:write", resource: origin + "/mcp", grantCreatedAt: now, createdAt: now, expiresAt: until, absoluteExpiresAt: until, lastUsedAt: null, revokedAt: null };
    await insertOauthTokens([{ ...common, id: sha256hex(secret), kind: "access" }, { ...common, id: sha256hex(refresh), kind: "refresh" }]);
    expect(code(await call(site.managing, "PUT", `/api/v1/me/connections/${connection}/agent-grant`, { name: "Notes", scopes: [...AGENT_SCOPES], artifacts: [site.slug], hostnames: [site.host] }))).toBe("200");
    const use = async (operation: string, args: object) => (await call(secret, "POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "reslope_sites_write", arguments: { operation, arguments: { slug: site.slug, ...args } } } }, { accept: "application/json, text/event-stream" })).text;
    return { connection, use };
  }
  it("leaves no work behind", async () => {
    const sent: string[] = [], owner = await account(), site = await liveSite(owner, files()), now = Date.now();
    __setSafeFetchTransportForTests({ lookup: async () => [{ address: "93.184.215.14" }], fetch: async url => { sent.push(url); return new Response("[]"); } });
    const { connection, use } = await app(owner, site);
    expect(await use("record_create", { collection: "posts", id: "p", data: { slug: "p", title: "Planned" }, publishAt: new Date(now + 60_000).toISOString() })).toContain("Planned");
    await use("webhook_create", { url: "https://hooks.example/x" });
    await use("import_set", { import: "blog", url: "https://cms.example/x", collection: "posts", fields: { title: "title" }, every: "5m" });
    const active = async () => (await call(site.managing, "GET", "/api/v1/me/agent-grants")).json.grants.find((one: any) => one.connectionId === connection).active;
    expect(await active()).toBe(true);
    expect(code(await call(owner, "DELETE", "/api/v1/me/connections/" + connection))).toBe("200");
    expect(await active()).toBe(false);
    await rbacQuery("UPDATE hosted_sites_imports SET next_at=1");
    await importDue(now + 1000); await sendDue(now + 1000); await runDue(now + 120_000);
    expect(sent).toEqual([]);
    expect((await hostedSiteReader.records(site.host, site.version, { collection: "posts", limit: 9, offset: 0 }))!.items).toEqual([]);
  });
});

describe("the log", () => {
  it("holds no keys from addresses", async () => {
    __setSafeFetchTransportForTests({ lookup: async () => [{ address: "93.184.215.14" }], fetch: async () => new Response("[]") });
    const site = await liveSite(await account(), files());
    await site.ask("PUT", site.at + "/site/imports/blog", { url: "https://cms.example/x?token=SECRETWORD&page=2", collection: "posts", fields: { title: "title" } });
    await site.ask("POST", site.at + "/site/webhooks", { url: "https://hooks.example/services/SECRETWORD?key=SECRETWORD" });
    expect(JSON.stringify([await rbacQuery("SELECT * FROM hosted_sites_audit"), await site.ask("GET", site.at + "/site/imports")])).not.toContain("SECRETWORD");
    expect((await site.ask("GET", site.at + "/site/imports")).imports[0].url).toBe("https://cms.example/…");
  });
  it("shows a token that reaches for another artifact of its person, and one that has ended", async () => {
    const owner = await account(), mine = await manager(owner), [a, b] = [await artifact(owner), await artifact(owner)], foreign = await artifact(await account()), bot = await grant(mine, { scopes: ["sites:publish"], artifacts: [a.slug] });
    const publish = ({ slug, version }: { slug: string; version: string }) => call(bot.token, "POST", `/api/v1/artifacts/${slug}/site/publish`, { version });
    expect([code(await publish(b)), code(await publish(foreign))]).toEqual(["404 not_found", "404 not_found"]);
    expect(await audited("site_publish")).toMatchObject([{ site_id: b.id, result: "denied" }]);
    await call(mine, "DELETE", "/api/v1/me/agent-grants/" + bot.grant.id);
    for (let index = 0; index < 3; index++) expect(code(await publish(a))).toBe("401 invalid_token");
    expect((await audited("site_publish")).filter(row => String(row.after_state).includes("invalid_token"))).toHaveLength(1);
  });
});

it("names that look like one of the server are refused below the default domain", async () => {
  vi.stubEnv("RESLOPE_SITES_DEFAULT_DOMAIN", "sites.example.net");
  const owner = await account(), site = await artifact(owner), bind = async (name: string) => code(await call(owner, "POST", `/api/v1/artifacts/${site.slug}/hosts`, { hostname: name + ".sites.example.net" }));
  for (const name of ["login", "lоgin", "log-in"]) expect(await bind(name), name).toBe("422 reserved_hostname");
  expect(await bind("x.login")).toBe("409 domain_not_verified");
  expect(await bind("my-blog")).toBe("200");
});

describe("on Reslope Cloud", () => {
  async function workspace() {
    await sitesOff();
    on({ RESLOPE_CLOUD: "on", RESLOPE_SITES_DEFAULT_DOMAIN: "sites.example.net", RESLOPE_CLOUD_DOMAIN: "cloud.example.com" });
    const { token: server } = await administrator(["tenants:admin", "domains:admin"]), owner = await account("acme");
    const { id } = (await call(server, "POST", "/api/v1/admin/workspaces", { name: "Acme", slug: "acme", administrator: owner.email })).json.workspace;
    const { site, version } = await createSite({ mode: "paste", html: "<h1>Site</h1>" }, { ownerId: owner.id, tenantId: id });
    await rbacQuery("UPDATE sites SET visibility='public',draft=FALSE,official_version_id=$2,official_revision=1 WHERE id=$1", [site.id, version.id]);
    return { server, mine: await manager(owner), slug: site.slug, at: `/api/v1/artifacts/${site.slug}` };
  }
  it("a workspace cannot undo what the operator suspended", async () => {
    const { server, mine } = await workspace(), own = (await grant(mine, { scopes: ["domains:admin"] })).token, { domain } = (await call(own, "POST", POOL, { domain: "acme.dev", includeSubdomains: true })).json;
    txt.set(domain.record.name, [domain.record.value]);
    expect(code(await call(own, "POST", `${POOL}/acme.dev/verify`))).toBe("200");
    await call(server, "POST", `${POOL}/acme.dev/suspend`, { reason: "phishing" });
    expect(code(await call(own, "DELETE", `${POOL}/acme.dev`))).toBe("403 domain_suspended");
    expect(code(await call(server, "DELETE", `${POOL}/acme.dev`))).toBe("200");
  });
  it("the review of a new site is not the approval that the site asks for", async () => {
    const { server, mine, slug, at } = await workspace(), host = "acme.sites.example.net";
    await call(server, "PUT", "/api/v1/admin/cloud-policy", { reviewNewSites: true });
    await call(mine, "PUT", at + "/site-policy", { require_review: true });
    const bot = (await grant(mine, { scopes: AGENT_SCOPES, artifacts: [slug], hostnames: [host] })).token, { version } = (await call(bot, "POST", at + "/site/versions", { files: { "public/index.html": "<h1>Agent</h1>" } })).json;
    await call(bot, "POST", at + "/site-reviews/requests", { version });
    const decide = (by: string) => call(by, "POST", at + "/site-reviews", { version, decision: "approve" });
    expect(code(await decide(server))).toBe("200");
    expect(code(await call(bot, "POST", at + "/site/publish", { version }))).toBe("403 review_required");
    expect(code(await decide(mine))).toBe("200");
    expect(code(await call(bot, "POST", at + "/site/publish", { version }))).toBe("200");
    expect(code(await call(bot, "POST", at + "/hosts", { hostname: host, enable: version }))).toBe("200");
  });
});
