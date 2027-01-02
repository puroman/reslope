import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { rbacQuery } from "@/lib/db";
import { getSiteBySlug } from "@/lib/db-sites";
import { getStorage } from "@/lib/storage";
import { createId } from "@/lib/metadata-model";
import { createSite } from "@/lib/sites";
import { account, audited, call, grant, liveSite, manager, notices, sitesOff, sitesOn, type Account, visitor } from "./fixtures/sites-api";

beforeEach(() => sitesOn());
afterEach(sitesOff);

const host = "www.example.dev", SCOPES = ["sites:write", "sites:publish", "sites:bind", "sites:unsandbox"];
const verified = (pattern: string) => rbacQuery("INSERT INTO hosted_sites_domains(id,pattern,trust,challenge,added_at,verified_at) VALUES($1,$2,'verified','x',1,1)", [createId("sdm"), pattern]);
const agent = async (owner: Account, terms = {}) => grant(await manager(owner), { scopes: SCOPES, allowCreate: true, hostnames: [host, "stage.example.dev"], ...terms });
const rules = (more: object) => JSON.stringify({ schemaVersion: 1, ...more });
async function created(token: string, files?: object) {
  const answer = await call(token, "POST", "/api/v1/sites", { title: "My site", ...(files && { files }) });
  expect(answer.status, answer.text).toBe(200);
  return { slug: answer.json.site.slug as string, version: answer.json.version as string, json: answer.json };
}
const at = (slug: string) => `/api/v1/artifacts/${slug}/site`;
async function live(token: string, files?: object) {
  const site = await created(token, files);
  for (const name of [host, "stage.example.dev"]) await verified(name);
  const publish = await call(token, "POST", at(site.slug) + "/publish", { version: site.version, audience: "anyone" });
  expect(publish.status, publish.text).toBe(200);
  const bound = await call(token, "POST", `/api/v1/artifacts/${site.slug}/hosts`, { hostname: host, enable: site.version });
  expect(bound.status, bound.text).toBe(200);
  return site;
}

describe("an agent", () => {
  it("creates, publishes and changes a site that belongs to its owner", async () => {
    const owner = await account(), { token } = await agent(owner), site = await live(token), visit = visitor();
    expect(site.json).toMatchObject({ site: { title: "My site", access: "private", officialVersion: null }, rules: { name: "My site" } });
    expect((await getSiteBySlug(site.slug))!.ownerId).toBe(owner.id);
    const first = await visit(host + "/");
    expect([first.status, first.headers.get("content-type"), first.headers.get("cache-control")]).toEqual([200, "text/html; charset=utf-8", "public, max-age=0, no-cache"]);
    expect(first.text).toContain("<h1>My site</h1>");

    const changed = await call(token, "PATCH", at(site.slug) + "/files", { set: { "public/index.html": "<h1>Second</h1>", "public/new.txt": "new" }, delete: ["public/style.css"], expectedVersion: site.version });
    expect(changed.json).toMatchObject({ published: false, files: 4, previousVersion: site.version });
    expect((await visit(host + "/")).text).toContain("My site");
    expect((await visit(host + "/new.txt")).status).toBe(404);
    expect((await call(token, "POST", at(site.slug) + "/publish", { version: changed.json.version, expectedRevision: 0 })).json.code).toBe("revision_conflict");
    expect((await call(token, "POST", at(site.slug) + "/publish", { version: changed.json.version, expectedRevision: 1 })).status).toBe(200);
    expect((await visit(host + "/")).text).toMatch(/<title>My site<\/title>[\s\S]*<h1>Second<\/h1>$/);
    expect((await visit(host + "/style.css")).status).toBe(404);
    expect(await notices(owner)).toContain(`A version of "My site" was published on ${host}.`);
    expect((await audited("site_publish"))[1]).toMatchObject({ result: "done", credential_name: "Agent" });

    await call(token, "POST", at(site.slug) + "/unpublish", {});
    expect((await visit(host + "/")).status).toBe(404);
  });

  it("reads back what it stored", async () => {
    const { token } = await agent(await account()), site = await created(token, { "public/index.html": "<p>é</p>", "public/a.bin": { base64: "/wD+" }, CNAME: "old.example", ".git/config": "secret" });
    expect((await call(token, "GET", at(site.slug) + "/files")).json.files.map((file: { path: string }) => file.path)).toEqual(["public/a.bin", "public/index.html"]);
    expect((await call(token, "GET", at(site.slug) + "/file?path=public/index.html")).json).toMatchObject({ text: "<p>é</p>", size: 9 });
    expect((await call(token, "GET", at(site.slug) + "/file?path=public/a.bin")).json).toMatchObject({ base64: "/wD+" });
    expect((await call(token, "GET", at(site.slug) + "/file?path=../x")).status).toBe(400);
    expect((await call(token, "GET", at(site.slug))).json).toMatchObject({ site: { latestVersion: site.version }, files: 2, problems: [] });
  });

  it("stays within what its owner allowed", async () => {
    const owner = await account(), other = await agent(owner, { allowCreate: false }), { token } = await agent(owner), site = await live(token);
    expect((await call(other.token, "POST", "/api/v1/sites", { title: "x" })).json.code).toBe("creation_not_granted");
    expect((await call(other.token, "PATCH", at(site.slug) + "/files", { set: { "public/index.html": "x" } })).status).toBe(404);
    const slugs = [site.slug], writer = await agent(owner, { scopes: ["sites:write"], artifacts: slugs }), elsewhere = await agent(owner, { artifacts: slugs, hostnames: ["else.example.dev"] });
    const next = await call(writer.token, "POST", at(site.slug) + "/versions", { files: { "public/index.html": "<h1>Three</h1>" } });
    expect(next.status, next.text).toBe(200);
    for (const [who, path, code] of [[writer, "/publish", "insufficient_scope"], [writer, "/unpublish", "insufficient_scope"], [elsewhere, "/publish", "hostname_not_granted"], [elsewhere, "/unpublish", "hostname_not_granted"]] as const) {
      expect((await call(who.token, "POST", at(site.slug) + path, { ...(path === "/publish" && { version: next.json.version }) })).json.code, path).toBe(code);
    }
    expect((await visitor()(host + "/")).text).toContain("My site");
    expect((await call(elsewhere.token, "PUT", at(site.slug) + "/access", { audience: "private" })).json.code).toBe("hostname_not_granted");
  });
});

describe("rules", () => {
  it("that are wrong refuse the upload and name the field, on every path", async () => {
    const owner = await account(), { token } = await agent(owner), site = await created(token), wrong = rules({ routes: [{ path: "/a", file: "public/none.html" }] });
    const before = (await rbacQuery("SELECT id FROM versions")).length;
    for (const answer of [
      await call(token, "POST", "/api/v1/sites", { title: "x", files: { "public/index.html": "x", "reslope.site.json": wrong } }),
      await call(token, "POST", at(site.slug) + "/versions", { files: { "public/index.html": "x", "reslope.site.json": wrong } }),
      await call(token, "PATCH", at(site.slug) + "/files", { set: { "reslope.site.json": wrong } }),
      await call(token, "POST", at(site.slug) + "/validate", { set: { "reslope.site.json": wrong } }),
    ]) expect([answer.status, answer.json.code, answer.json.details.issues[0].field]).toEqual([422, "invalid_site_rules", "routes.0.file"]);
    // The ordinary upload of an artifact ends in the same check.
    await expect(createSite({ mode: "folder", files: [{ relpath: "index.html", bytes: Buffer.from("x") }, { relpath: "reslope.site.json", bytes: Buffer.from(wrong) }] } as never, { ownerId: owner.id })).rejects.toMatchObject({ code: "invalid_site_rules" });
    expect((await rbacQuery("SELECT id FROM versions")).length).toBe(before);
    expect((await call(token, "POST", at(site.slug) + "/validate", { set: { "public/b.html": "x" } })).json).toMatchObject({ valid: true });
  });

  it("name a main address only if it is bound to the site", async () => {
    const { token } = await agent(await account()), site = await live(token);
    await call(token, "POST", `/api/v1/artifacts/${site.slug}/hosts`, { hostname: "stage.example.dev" });
    const save = async (canonicalHost: string) => (await call(token, "PATCH", at(site.slug) + "/files", { set: { "reslope.site.json": rules({ site: { canonicalHost } }) } })).json.version;
    expect((await call(token, "POST", at(site.slug) + "/publish", { version: await save("other.example.dev") })).json).toMatchObject({ code: "canonical_host_not_bound" });
    const version = await save("stage.example.dev");
    expect((await call(token, "POST", at(site.slug) + "/publish", { version })).status).toBe(200);
    expect((await visitor()(host + "/")).status).toBe(200);
    await call(token, "POST", `/api/v1/artifacts/${site.slug}/hosts/stage.example.dev/enable`, { version });
    const moved = await visitor()(host + "/a?b=1");
    expect([moved.status, moved.headers.get("location")]).toEqual([301, "https://stage.example.dev/a?b=1"]);
  });
});

it("an unfinished change leaves no files behind", async () => {
  const { token } = await agent(await account()), site = await created(token), storage = getStorage() as ReturnType<typeof getStorage> & { listStoredVersions(): Promise<unknown[]> };
  const stored = (await storage.listStoredVersions()).length;
  expect((await call(token, "POST", at(site.slug) + "/versions", { files: { "public/index.html": "x" }, expectedVersion: "ver_old" })).json.code).toBe("version_conflict");
  const both = await Promise.all([1, 2].map(number => call(token, "PATCH", at(site.slug) + "/files", { set: { "public/index.html": `${number}` } })));
  const refused = both.filter(({ status }) => status === 409).length;
  expect((await storage.listStoredVersions()).length).toBe(stored + 2 - refused);
});

describe("a visitor", () => {
  const page = "<style>p{color:red}</style><p>Hello</p>";
  it("gets each answer with its own headers", async () => {
    const { token } = await agent(await account());
    await live(token, {
      "public/index.html": page, "public/app.0123abcd.js": "1", "public/plain.js": "2", "public/pic.svg": "<svg/>", "public/movie.mp4": "0123456789", "templates/404.html": "<h1>Nothing here</h1>", "secret.txt": "secret",
      "reslope.site.json": rules({ inlineStyles: "hashes", notFound: { file: "templates/404.html" }, redirects: [{ from: "/old", to: "/plain.js" }], gone: ["/gone"], headers: { "X-Frame-Options": "DENY" }, csp: { "connect-src": ["https://api.example.com"] }, indexing: { noindex: ["/plain.js"] } }),
    });
    const visit = visitor(), first = await visit(host + "/"), policy = first.headers.get("content-security-policy")!;
    expect(policy).toMatch(/style-src 'self' 'sha256-[A-Za-z0-9+/]{43}='/);
    expect(policy).toContain("connect-src https://api.example.com; ");
    expect(policy).toContain("frame-ancestors 'none'; worker-src 'none'");
    const etag = first.headers.get("etag")!;
    const again = await visit(host + "/", { "if-none-match": `W/${etag}, "x"` });
    expect([again.status, again.text]).toEqual([304, ""]);
    expect(visit.asked).toEqual(["state", "manifest", "file", "state"]);

    const cache = async (path: string) => (await visit(host + path)).headers.get("cache-control");
    expect(await cache("/app.0123abcd.js")).toBe("public, max-age=31536000, immutable");
    expect(await cache("/plain.js")).toBe("public, max-age=300");
    expect((await visit(host + "/plain.js")).headers.get("x-robots-tag")).toBe("noindex");
    const missing = await visit(host + "/nope"), gone = await visit(host + "/gone");
    expect([missing.status, missing.text, missing.headers.get("cache-control"), missing.headers.get("x-robots-tag")]).toEqual([404, "<h1>Nothing here</h1>", "no-store", "noindex"]);
    expect(gone.status).toBe(410);
    for (const path of ["/secret.txt", "/reslope.site.json", "/templates/404.html", "/api/v1/instance", "/mcp"]) expect((await visit(host + path)).status, path).toBe(404);
    const moved = await visit(host + "/old?x=1");
    expect([moved.status, moved.headers.get("location")]).toEqual([301, "/plain.js?x=1"]);
    expect((await visit(host + "/", {}, "POST")).status).toBe(405);
    const picture = await visit(host + "/pic.svg", { "sec-fetch-dest": "document" });
    expect([picture.headers.get("content-disposition"), picture.headers.get("content-security-policy")]).toEqual(["attachment", expect.stringContaining("sandbox")]);
  });

  it("gets a part of a film", async () => {
    const { token } = await agent(await account()), visit = visitor();
    await live(token, { "public/index.html": page, "public/movie.mp4": "0123456789" });
    for (const [range, status, text, content] of [["bytes=2-4", 206, "234", "bytes 2-4/10"], ["bytes=-3", 206, "789", "bytes 7-9/10"], ["bytes=8-99", 206, "89", "bytes 8-9/10"], ["bytes=10-", 416, "", "bytes */10"], ["bytes=1-2,4-5", 200, "0123456789", null]] as const) {
      const answer = await visit(host + "/movie.mp4", { range });
      expect([answer.status, answer.text, answer.headers.get("content-range")], range).toEqual([status, text, content]);
    }
    expect((await visit(host + "/movie.mp4", { range: "bytes=0-1", "if-range": "\"old\"" })).status).toBe(200);
  });

  it("gets nothing from the cache once the site is closed", async () => {
    const owner = await account(), { token } = await agent(owner), site = await live(token), visit = visitor(), { headers } = await visit(host + "/");
    expect((await call(token, "PUT", at(site.slug) + "/access", { audience: "private" })).status).toBe(200);
    expect((await visit(host + "/", { "if-none-match": headers.get("etag")! })).status).toBe(404);
    expect((await call(token, "PUT", at(site.slug) + "/access", { audience: "public" })).status).toBe(200);
    expect((await visit(host + "/")).status).toBe(200);
  });
});

describe("a blog", () => {
  it("changes every list and page with one publication", async () => {
    const { starter } = await import("@/lib/site-rules"), site = await liveSite(await account(), starter("blog", "Notes")), visit = visitor();
    const read = async (path: string) => (await visit(site.host + path)).text;
    expect(await read("/")).toContain("There is nothing here yet.");
    await site.ask("POST", site.at + "/records/posts", { id: "first", data: { slug: "first", title: "First <post>", body: "Hello **world**", tags: ["big news"] } });
    for (const path of ["/", "/rss.xml", "/sitemap.xml"]) expect(await read(path)).not.toContain("first");
    await site.ask("POST", site.at + "/records/posts/first/publish", { revision: (await site.ask("GET", site.at + "/records/posts/first")).record.revision.id });
    expect(await read("/posts/first")).toMatch(/<title>First &lt;post&gt; · Notes<\/title>[\s\S]*<strong>world<\/strong>/);
    for (const path of ["/", "/rss.xml", "/sitemap.xml", "/tags/big%20news"]) expect(await read(path)).toContain(`/posts/first`);
    expect(await read("/sitemap.xml")).toContain(`<loc>https://${site.host}/tags/big%20news</loc>`);
    const etag = (await visit(site.host + "/posts/first")).headers.get("etag")!;
    expect((await visit(site.host + "/posts/first", { "if-none-match": etag })).status).toBe(304);
    await site.ask("PATCH", site.at + "/records/posts/first", { data: { slug: "one" }, publish: true, redirectOldSlug: true });
    expect([(await visit(site.host + "/posts/first")).headers.get("location"), (await read("/sitemap.xml")).includes("/posts/first")]).toEqual(["/posts/one", false]);
    await site.ask("POST", site.at + "/records/posts/first/unpublish", {});
    for (const path of ["/", "/rss.xml", "/sitemap.xml"]) expect(await read(path)).not.toContain("/posts/one");
    expect((await visit(site.host + "/posts/one", { "if-none-match": etag })).status).toBe(404);
  });
  it("refuses a template that could run a value as code", async () => {
    const site = await liveSite(await account(), { "public/index.html": "x" });
    const answer = await call(site.token, "PATCH", site.at + "/site/files", { set: { "reslope.site.json": JSON.stringify({ schemaVersion: 1, routes: [{ path: "/a", template: "t/a.html" }] }), "t/a.html": "\n<script>{{ page.path }}</script>" } });
    expect([answer.status, answer.json.code, answer.json.details.issues]).toEqual([422, "invalid_site_rules", [{ field: "t/a.html", message: expect.stringMatching(/^t\/a.html, line 2: A value cannot be used in a script/) }]]);
  });
});
