import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { rbacQuery } from "@/lib/db";
import { account, call, grant, liveSite, origin, sitesOff, sitesOn, verified, visitor, type Account } from "./fixtures/sites-api";

beforeEach(() => sitesOn({ RESLOPE_SITES_PREVIEW_DOMAIN: "drafts.example.com" }));
afterEach(sitesOff);

const rules = JSON.stringify({ schemaVersion: 1, collections: { posts: { public: true, publicFields: ["slug", "title"], fields: { slug: { type: "slug", required: true }, title: { type: "string", required: true }, secret: { type: "string" } } } },
  routes: [{ path: "/blog", template: "templates/list.html" }, { path: "/blog/:slug", template: "templates/post.html", collection: "posts", lookup: "slug" }] });
const files = (home: string) => ({
  "reslope.site.json": rules, "public/index.html": `<!doctype html><title>Home</title><link rel="stylesheet" href="/app.css"><h1 style="background:url(/a.png)">${home}</h1><a href="/blog">Blog</a><img srcset="/a.png 1x, /b.png 2x">`, "public/app.css": "@import '/x.css'; h1{background:url(/a.png)}",
  "templates/post.html": "<h1>{{ record.title }}</h1>{{ record.secret }}", "templates/list.html": "{% for post in collections.posts %}<a href=\"{{ post.url }}\">{{ post.title }}</a>{% endfor %}",
});
type Live = Awaited<ReturnType<typeof liveSite>>;
const code = async (token: string | Account, method: string, path: string, body?: unknown) => { const answer = await call(token, method, path, body); return answer.json?.code ?? answer.status; };
async function drafted() {
  const owner = await account(), site = await liveSite(owner, files("Live"));
  const { record } = await site.ask("POST", site.at + "/records/posts", { id: "one", data: { slug: "one", title: "Published", secret: "hidden" }, publish: true });
  const { version } = await site.ask("POST", site.at + "/site/versions", { files: files("Draft") });
  const next = (await site.ask("PATCH", site.at + "/records/posts/one", { data: { title: "Next title" } })).record.revision.id as string;
  await site.ask("POST", site.at + "/records/posts", { id: "two", data: { slug: "two", title: "Only a draft" } });
  return { owner, site, version, next, first: record.revision.id as string };
}
const create = (site: Live, body: object = {}, by: string | Account = site.token) => call(by, "POST", site.at + "/site/previews", body).then(answer => answer.json);
/** Opens the link as a browser does and returns the later requests of the same browser. */
async function opened(url: string) {
  const open = visitor(), first = await open(url.slice("https://".length)), cookie = first.headers.get("set-cookie") ?? "", { host } = new URL(url);
  return { first, cookie, host, get: (path: string, headers = {}) => open(host + path, { cookie: "theme=dark; " + cookie.split(";")[0], ...headers }) };
}

describe("a preview on an address of its own", () => {
  it("shows the drafts to the one who opened the link, and nothing to anybody else", async () => {
    const { site } = await drafted(), made = await create(site), tab = await opened(made.url);
    expect(made.preview).toMatchObject({ view: "page", drafts: true, opened: false });
    expect(tab.host).toMatch(/^[a-f0-9]{32}\.drafts\.example\.com$/);
    expect(tab.first).toMatchObject({ status: 303 });
    expect(tab.first.headers.get("location")).toBe("/");
    expect(tab.cookie).toMatch(/^__Host-preview=[\w-]{40,}; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=\d+$/);
    const home = await tab.get("/");
    expect(home.text).toContain("Draft");
    for (const [name, value] of Object.entries({ "cache-control": "private, no-store", "x-robots-tag": "noindex, nofollow", "referrer-policy": "no-referrer" })) expect(home.headers.get(name), name).toBe(value);
    expect(home.headers.get("content-security-policy")).toContain("worker-src 'none'");
    expect((await tab.get("/blog")).text).toMatch(/<a href="\/blog\/(?:two">Only a draft|one">Next title)<\/a><a href="\/blog\/(?:one">Next title|two">Only a draft)<\/a>/);
    expect((await tab.get("/blog/one")).text).toContain("Next title");
    expect((await tab.get("/blog/one")).text).not.toContain("hidden");
    expect((await tab.get("/app.css")).headers.get("cache-control")).toBe("private, no-store");
    expect((await tab.get("/app.css", { range: "bytes=0-6" }))).toMatchObject({ status: 206, text: "@import" });
    expect((await tab.get("/sitemap.xml")).status).toBe(404);

    expect((await visitor()(tab.host + "/")).status).toBe(404);
    expect((await visitor()(tab.host + "/_preview/" + made.url.split("/").at(-1))).status).toBe(404);
    const other = await create(site), session = tab.cookie.split(";")[0];
    expect((await visitor()(new URL(other.url).host + "/", { cookie: session })).status).toBe(404);
    expect((await visitor()(site.host + "/blog/two", { cookie: session })).status).toBe(404);
    expect((await visitor()(site.host + "/")).text).toContain("Live");
    expect(new URL(other.url).host).not.toBe(tab.host);
  });

  it("keeps to the revisions that were chosen, whatever is written later", async () => {
    const { site, next, first } = await drafted(), all = await opened((await create(site)).url);
    const exact = await opened((await create(site, { drafts: false, version: site.version, revisions: [{ collection: "posts", record: "one", revision: next }] })).url), live = await opened((await create(site, { drafts: false })).url);
    await new Promise(resolve => setTimeout(resolve, 5));
    await site.ask("PATCH", site.at + "/records/posts/one", { data: { title: "Written later" } });
    expect((await all.get("/blog/one")).text).toContain("Next title");
    expect((await exact.get("/")).text).toContain("Live");
    expect((await exact.get("/blog/one")).text).toContain("Next title");
    expect((await exact.get("/blog/two")).status).toBe(404);
    expect((await live.get("/blog/one")).text).toContain("Published");
    expect(await code(site.token, "POST", site.at + "/site/previews", { revisions: [{ collection: "posts", record: "two", revision: first }] })).toBe("not_found");
  });

  it("ends with its time, its token, the scope, the artifact and the owner", async () => {
    const { owner, site } = await drafted(), { token, grant: { id } } = await grant(site.managing, { name: "Looker", scopes: ["sites:preview"], artifacts: [site.slug] });
    const tab = async () => { const one = await opened((await create(site, {}, token)).url); expect((await one.get("/")).status).toBe(200); return one; };
    const narrowed = await tab();
    await call(site.managing, "PATCH", "/api/v1/me/agent-grants/" + id, { scopes: ["sites:review"] });
    expect((await narrowed.get("/")).status).toBe(404);
    await call(site.managing, "PATCH", "/api/v1/me/agent-grants/" + id, { scopes: ["sites:preview"] });
    const late = await tab();
    await rbacQuery("UPDATE hosted_sites_previews SET expires_at=1");
    expect((await late.get("/")).status).toBe(404);
    const old = await create(site, {}, token);
    await rbacQuery("UPDATE hosted_sites_previews SET link_until=1");
    expect((await opened(old.url)).first.status).toBe(404);
    const closed = await create(site, {}, token), one = await opened(closed.url);
    expect((await site.ask("GET", site.at + "/site/previews")).previews.map((each: { id: string }) => each.id)).toContain(closed.preview.id);
    await call(token, "DELETE", `${site.at}/site/previews/${closed.preview.id}`);
    expect((await one.get("/")).status).toBe(404);
    const revoked = await tab();
    await call(site.managing, "DELETE", "/api/v1/me/agent-grants/" + id);
    expect((await revoked.get("/")).status).toBe(404);
    const person = await opened((await create(site, {}, owner)).url);
    expect((await person.get("/")).status).toBe(200);
    await rbacQuery("UPDATE sites SET owner_id=$2,tenant_id='elsewhere' WHERE id=$1", [site.id, (await account()).id]).catch(() => rbacQuery("UPDATE sites SET deleted_at=1 WHERE id=$1", [site.id]));
    expect((await person.get("/")).status).toBe(404);
  });

  it("needs a domain that shares nothing with any site", async () => {
    const { site } = await drafted(), { url } = await create(site);
    await verified("old.example.com");
    expect(await code(site.token, "POST", site.at + "/site/previews", { view: "page" })).toBe("no_preview_domain");
    expect((await opened(url)).first.status).toBe(404);
    expect((await create(site)).preview.view).toBe("reader");
  });
});

describe("a preview in the sandbox of the app", () => {
  const plain = (path: string, headers = {}) => call(null, "GET", path.replace(origin, ""), undefined, headers);
  it("opens once, without an origin, and keeps its addresses together", async () => {
    const { site } = await drafted(), made = await create(site, { view: "reader" });
    expect(made.url).toMatch(/^https:\/\/app\.example\.org\/api\/site-previews\/open\/[\w-]{40,}$/);
    const first = await plain(made.url), root = first.headers.get("location")!;
    expect(first.status).toBe(303);
    expect((await plain(made.url)).status).toBe(404);
    const home = await plain(root), base = new URL(root).pathname, policy = home.headers.get("content-security-policy")!;
    expect(policy).toMatch(/^sandbox allow-/);
    expect(policy).not.toContain("allow-same-origin");
    expect(policy).toContain(`default-src ${root}`);
    expect(policy).toContain("worker-src 'none'");
    expect(home.headers.get("cache-control")).toBe("private, no-store");
    expect(home.text).toMatch(new RegExp(`<link rel="stylesheet" href="${base}app.css">.*<h1 style="background:url\\(${base}a.png\\)">Draft</h1><a href="${base}blog">`, "s"));
    expect(home.text).toContain(`srcset="${base}a.png 1x, ${base}b.png 2x"`);
    expect((await plain(root + "app.css")).text).toBe(`@import '${base}x.css'; h1{background:url(${base}a.png)}`);
    expect((await plain(root + "blog/two")).text).toContain("Only a draft");
    expect((await plain(root + "blog/none")).status).toBe(404);
  });

  it("gives its maker each page as text", async () => {
    const { owner, site } = await drafted(), { preview: { id } } = await create(site), at = `${site.at}/site/previews/${id}/page`;
    expect((await call(site.token, "GET", at + "?path=/blog/two")).json).toMatchObject({ status: 200, type: "text/html; charset=utf-8", text: expect.stringContaining("Only a draft") });
    expect((await call(site.token, "GET", at + "?path=/nowhere")).json.status).toBe(404);
    expect(await code(owner, "GET", at)).toBe("not_found");
    const reviewer = (await grant(site.managing, { scopes: ["sites:review"], artifacts: [site.slug] })).token;
    expect(await code(reviewer, "POST", site.at + "/site/previews", {})).toBe("insufficient_scope");
  });
});
