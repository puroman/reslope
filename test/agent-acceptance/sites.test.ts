// An agent moves a website to this server from nothing to its own host names, without a browser, a session or a click. It does the same over HTTP, over MCP and with the command line.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bootstrapManager } from "@/lib/application/hosted-sites/management";
import { checkTraffic } from "@/lib/application/hosted-sites/upkeep";
import { rbacQuery, rbacTransaction } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { __resetCertificatesForTests } from "@/lib/hosted-site-reader";
import { __setSafeFetchTransportForTests } from "@/lib/safe-fetch";
import { __setSiteDnsForTests } from "@/lib/site-dns";
import { __setShareCertificateForTests } from "@/lib/site-shares";
import { interfaces, type Ask } from "../fixtures/site-interfaces";
import { call, notices, sitesOff, sitesOn, visitor, webServer } from "../fixtures/sites-api";

const EMAIL = "owner@work.example", HOME = "old.example.dev", WWW = "www." + HOME, STAGING = "staging." + HOME, SHARES = "shares.example.net", HERE = "203.0.113.5", ELSEWHERE = "198.51.100.7";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
/** The DNS provider, where an agent changes the records with a credential of its own. */
const dns = { txt: new Map<string, string[]>(), addresses: new Map<string, string[]>() };
/** The website as it is today, on another server. */
const page = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><meta name="description" content="About ${title}"><link rel="canonical" href="https://${HOME}/"><link rel="stylesheet" href="/site.css?v=1"></head><body>${body}</body></html>`;
const website: Record<string, { type: string; body: string | Buffer }> = {
  "/": { type: "text/html; charset=utf-8", body: page("Home", '<h1>Home</h1><a href="/game.html">Play</a><a href="https://elsewhere.example/">Elsewhere</a><img src="/img/dot.png" alt="">') },
  "/game.html": { type: "text/html; charset=utf-8", body: page("Game", "<h1>Game</h1>").replace(`https://${HOME}/"`, `https://${HOME}/game.html"`) },
  "/app/web.html": { type: "text/html; charset=utf-8", body: page("App", '<script src="/app/web.js"></script>').replace(`https://${HOME}/"`, `https://${HOME}/app/web.html"`) },
  "/app/web.js": { type: "application/javascript; charset=utf-8", body: "document.title += '!'" }, "/site.css": { type: "text/css; charset=utf-8", body: "body { color: #222; background: url(/img/dot.png) }" },
  "/img/dot.png": { type: "image/png", body: PNG },
  "/sitemap.xml": { type: "application/xml", body: `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://${HOME}/</loc></url><url><loc>https://${HOME}/game.html</loc></url></urlset>` },
  "/robots.txt": { type: "text/plain; charset=utf-8", body: `User-agent: *\nAllow: /\n\nSitemap: https://${HOME}/sitemap.xml\n` },
};
/** Only a script opens it, so no link leads to it. */
const HIDDEN = ["/app/web.html", "/nothing-here"];
const field = { slug: { type: "slug", required: true }, title: { type: "string", required: true }, body: { type: "markdown" }, image: { type: "asset" } };
const collection = { public: true, publicFields: Object.keys(field), fields: field };
const rules = {
  schemaVersion: 1, site: { name: "Example", canonicalHost: HOME }, collections: { posts: collection },
  routes: [{ path: "/blog", template: "templates/list.html", collection: "posts" }, { path: "/blog/:slug", template: "templates/post.html", collection: "posts", lookup: "slug", schemaType: "BlogPosting" }],
};
const list = '<html><head>{{ seo }}</head><body>{% for one in records %}<a href="{{ one.url }}">{{ one.title }}</a>{% endfor %}</body></html>', single = "<html><head>{{ seo }}</head><body><h1>{{ record.title }}</h1>{{ record.image | picture }}{{ record.body | markdown }}</body></html>";

let front: Awaited<ReturnType<typeof webServer>>;
beforeEach(async () => {
  sitesOn({ RESLOPE_ADMIN_EMAILS: EMAIL, RESLOPE_PUBLIC_SHARE_DOMAIN: SHARES, RESLOPE_SITES_ADDRESSES: HERE });
  front = await webServer([HOME, WWW, STAGING]);
  vi.stubEnv("RESLOPE_SITES_TLS_ADDRESS", front.address);
  for (const name of [HOME, WWW]) dns.addresses.set(name, [ELSEWHERE]);
  __setSiteDnsForTests({ txt: async name => dns.txt.get(name) ?? [], addresses: async name => dns.addresses.get(name) ?? [] });
  __setShareCertificateForTests({ issuer: "Test", names: ["*." + SHARES, SHARES], validFrom: new Date(0).toISOString(), validUntil: new Date(Date.now() + 86_400_000).toISOString(), trusted: true });
  __setSafeFetchTransportForTests({ lookup: async () => [{ address: "93.184.215.14" }], fetch: async address => {
    const { pathname } = new URL(address), found = website[pathname];
    return new Response(found ? found.body as BodyInit : "Not found", { status: found ? 200 : 404, headers: { "Content-Type": found?.type ?? "text/html" } });
  } });
});
afterEach(async () => {
  __setSiteDnsForTests(null); __setShareCertificateForTests(undefined); __setSafeFetchTransportForTests(null); __resetCertificatesForTests();
  dns.txt.clear(); dns.addresses.clear();
  await front.close();
  await sitesOff();
});

describe.each(Object.entries<Ask>(interfaces))("over %s", (_via, ask) => {
  it("an agent moves a website to its own host names, adds a blog and takes it back", async () => {
    // The owner runs one command in the container, once. That is all that a person does.
    const owner = await upsertUser({ authProvider: "oidc", providerSubject: "owner", email: EMAIL, emailVerified: true });
    const { credential } = await rbacTransaction(q => bootstrapManager(q, EMAIL, Date.now())), asked: string[] = [];
    const by = (token: string) => async (name: string, input: Record<string, unknown> = {}) => {
      const answer = await ask(token, name, input);
      asked.push(name);
      expect([answer.status, answer.code], `${name}: ${JSON.stringify(answer.json)}`).toEqual([200, null]);
      expect(JSON.stringify(answer.json)).not.toMatch(/confirm(?:ation)? in (?:a|the) browser/i);
      return answer.json;
    };
    const refused = async (token: string, name: string, input: Record<string, unknown>) => { const { status, code } = await ask(token, name, input); return `${status} ${code}`; };
    const given = await by(credential)("grant_create", { name: "Mover", scopes: ["sites:write", "sites:publish", "sites:bind", "sites:unsandbox", "domains:admin"], allowCreate: true, hostnames: [HOME, WWW, STAGING], expiresInDays: 1 }), { token } = given;
    const agent = by(token), get = visitor(), show = async (address: string) => { const { status, headers, text } = await get(address); return { status, text, to: headers.get("location"), robots: headers.get("x-robots-tag") }; };

    // The domain, proven with a record that changes no traffic.
    const { domain } = await agent("domain_add", { domain: HOME, includeSubdomains: true });
    expect(await refused(token, "domain_verify", { domain: HOME })).toMatch(/^409|^422/);
    dns.txt.set(domain.record.name, [domain.record.value]);
    expect((await agent("domain_verify", { domain: HOME })).domain.state).toBe("verified");

    // What the website has, and a site made of it. One file is forgotten, and the comparison finds it.
    const files: Record<string, unknown> = { "reslope.site.json": JSON.stringify(rules), "templates/list.html": list, "templates/post.html": single };
    for (const [path, { body }] of Object.entries(website)) if (!/sitemap|robots|game/.test(path)) files[`public${path === "/" ? "/index.html" : path}`] = typeof body === "string" ? body : { base64: body.toString("base64") };
    const { site: { slug }, version: first } = await agent("site_create", { title: "Example", files }), source = "https://" + HOME;
    const inventory = await agent("site_compare", { slug, source });
    expect(inventory.pages.map((one: { path: string }) => one.path)).toEqual(["/", "/game.html", "/img/dot.png", "/robots.txt", "/site.css?v=1", "/sitemap.xml"]);
    expect(inventory.pages[1]).toMatchObject({ status: 200, type: "text/html", title: "Game", canonical: "/game.html" });
    const paths = [...inventory.pages.map((one: { path: string }) => one.path), ...HIDDEN, "/app/web.js"];

    // Articles with a picture.
    const { media } = await agent("media_upload", { slug, content: PNG.toString("base64"), name: "dot.png", alt: "A dot" });
    const { record } = await agent("record_create", { slug, collection: "posts", id: "hello", data: { slug: "hello", title: "Hello", body: "# First", image: media.id } });
    await agent("site_publish", { slug, version: first, audience: "public", records: [{ collection: "posts", record: "hello", revision: record.revision.id }] });

    // All names belong to the site, and staging alone is switched on.
    for (const hostname of [HOME, WWW]) await agent("host_bind", { slug, hostname, ...(hostname === HOME && { canonical: true }) });
    await agent("host_bind", { slug, hostname: STAGING, staging: true, enable: first });
    const before = await agent("site_compare", { slug, source, hostname: STAGING, paths });
    expect(before.differences.map((one: { path: string }) => one.path)).toEqual(["/game.html"]);
    const { version } = await agent("site_files_update", { slug, set: { "public/game.html": website["/game.html"].body as string } });
    await agent("site_publish", { slug, version });
    await agent("host_enable", { slug, hostname: STAGING, version });
    expect(await agent("site_compare", { slug, source, hostname: STAGING, paths })).toMatchObject({ checked: paths.length, same: paths.length, differences: [], failed: [], left: [] });
    expect(await show(STAGING + "/blog/hello")).toMatchObject({ status: 200, text: expect.stringContaining("<h1>First</h1>"), robots: expect.stringContaining("noindex") });
    expect((await show(HOME + "/")).status).toBe(404);

    // The real names, switched on and checked with their certificates before the DNS moves.
    for (const hostname of [HOME, WWW]) await agent("host_enable", { slug, hostname, version });
    for (const hostname of [HOME, WWW]) expect(await agent("certificate_issue", { hostname })).toMatchObject({ hostname, issued: true });
    expect(await agent("site_compare", { slug, source, hostname: HOME, paths })).toMatchObject({ same: paths.length, differences: [], failed: [] });
    expect(await show(WWW + "/game.html?level=2")).toMatchObject({ status: 301, to: `https://${HOME}/game.html?level=2` });
    const live = async () => (await agent("site_list", { slug })).sites[0].hosts.filter((one: { live: boolean }) => one.live).map((one: { hostname: string }) => one.hostname);
    await checkTraffic();
    expect(await live()).toEqual([]);
    for (const name of [HOME, WWW]) dns.addresses.set(name, [HERE]);
    await checkTraffic();
    expect(await live()).toEqual([HOME, WWW]);

    // A page on the share domain as well.
    const { share } = await agent("share_enable", { slug, version });
    expect((await show(share.hostname + "/")).status).toBe(200);

    // The app is where it was, and nothing of it is on the host names of the site.
    expect((await call(null, "GET", `/api/v1/artifacts/${slug}?view=metadata&controls=reader`)).status).toBe(200);
    expect((await call(null, "POST", "/mcp", {})).status).toBe(401);
    for (const path of [`/api/v1/artifacts/${slug}`, "/mcp", "/login", "/s/" + slug]) expect((await show(HOME + path)).status, path).toBe(404);

    // The icon of the browser tab: the one of the server, then one of its own without a new version, and back.
    expect((await agent("site_icon_get", { slug })).icon).toEqual({ source: "server" });
    expect((await show(HOME + "/favicon.ico")).text).toBe("the icon of this server");
    expect((await agent("site_icon_set", { slug, content: PNG.toString("base64") })).icon).toMatchObject({ source: "setting", type: "image/png" });
    expect((await show(HOME + "/")).text).toMatch(/<link rel="icon" type="image\/png" href="\/favicon\.ico\?v=/);
    expect((await get(HOME + "/favicon.ico")).headers.get("content-type")).toBe("image/png");
    await agent("site_icon_remove", { slug });
    expect((await show(HOME + "/favicon.ico")).text).toBe("the icon of this server");

    // A change of an article and back.
    const second = await agent("record_save", { slug, collection: "posts", record: "hello", data: { title: "Hello again" } });
    expect((await show(HOME + "/blog")).text).toContain(">Hello<");
    await agent("record_publish", { slug, collection: "posts", record: "hello", revision: second.record.revision.id });
    expect((await show(HOME + "/blog")).text).toContain(">Hello again<");
    await agent("record_rollback", { slug, collection: "posts", record: "hello", revision: record.revision.id });
    expect((await show(HOME + "/blog")).text).toContain(">Hello<");
    await agent("site_rollback", { slug, version: first });
    expect((await show(HOME + "/game.html")).status).toBe(404);
    await agent("site_rollback", { slug, version });
    expect((await show(HOME + "/game.html")).status).toBe(200);
    await agent("site_unpublish", { slug });
    for (const host of [HOME, STAGING, share.hostname]) expect((await show(host + "/")).status, host).toBe(404);
    await agent("site_publish", { slug, version });
    await agent("host_enable", { slug, hostname: HOME, version });

    // A token for daily work writes drafts, and everything that visitors could see is refused.
    const writer = (await by(credential)("grant_create", { name: "Writer", scopes: ["sites:write"], artifacts: [slug], expiresInDays: 1 })).token;
    await by(writer)("record_save", { slug, collection: "posts", record: "hello", data: { title: "A draft" } });
    for (const [name, input] of [["record_publish", { collection: "posts", record: "hello", revision: second.record.revision.id }], ["site_publish", { version }], ["host_bind", { hostname: "other." + HOME }], ["host_disable", { hostname: HOME }], ["share_enable", { version }], ["site_icon_set", { content: PNG.toString("base64") }]] as const) expect(await refused(writer, name, { slug, ...input }), name).toBe("403 insufficient_scope");
    expect(await refused(writer, "domain_list", {})).toMatch(/^403 /);
    expect(await refused(writer, "grant_create", { name: "More", scopes: ["sites:publish"], expiresInDays: 1 })).toMatch(/^40[13] /);
    expect((await show(HOME + "/blog")).text).toContain(">Hello<");

    // Everything is in the log and was told to the owner, and a token that has ended does nothing.
    const log = (await by(credential)("audit_list", { slug, limit: 100 })).entries as { action: string; result: string }[];
    for (const action of ["site_publish", "host_bind", "host_enable", "record_publish", "site_rollback", "site_unpublish"]) expect(log.some(one => one.action === action && one.result === "done"), action).toBe(true);
    expect(log.some(one => one.action === "host_bind" && one.result === "denied")).toBe(true);
    expect((await notices({ id: owner.id } as never)).join("\n")).toContain(`https://${HOME}/`);
    await by(credential)("grant_revoke", { grantId: given.grant.id });
    expect(await refused(token, "site_publish", { slug, version })).toBe("401 invalid_token");
    expect((await show(HOME + "/")).status).toBe(200);
    // Nobody signed in at any time.
    expect(await rbacQuery("SELECT id FROM sessions")).toEqual([]);
    expect(new Set(asked).size).toBeGreaterThan(20);
  }, 60_000);

  it("a site that an agent published keeps its styles when people open it in the library", async () => {
    await upsertUser({ authProvider: "oidc", providerSubject: "owner", email: EMAIL, emailVerified: true });
    const { credential } = await rbacTransaction(q => bootstrapManager(q, EMAIL, Date.now()));
    const { token } = (await ask(credential, "grant_create", { name: "Maker", scopes: ["sites:write", "sites:publish"], allowCreate: true, expiresInDays: 1 })).json;
    const home = '<!doctype html><html><head><title>Tides</title><link rel="stylesheet" href="site.css"></head><body></body></html>';
    const files = { "reslope.site.json": '{"schemaVersion":1}', "public/index.html": home, "public/site.css": "h1{color:teal}", "public/coast/index.html": home, "public/coast/site.css": "h1{color:navy}" };
    const { site: { slug }, version } = (await ask(token, "site_create", { title: "Tides", files })).json;
    expect((await ask(token, "site_publish", { slug, version, audience: "public" })).status).toBe(200);
    for (const [path, style] of [["", "teal"], ["public/coast/index.html", "navy"]]) {
      const { text } = await call(null, "GET", `/api/preview/${slug}/${path}`), base = /<base href="([^"]+)">/.exec(text)![1];
      expect(await call(null, "GET", base + "site.css"), path).toMatchObject({ status: 200, text: expect.stringContaining(style) });
    }
  });
});
