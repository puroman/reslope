import { differences, look } from "../packages/sites/src/compare";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __setSafeFetchTransportForTests } from "@/lib/safe-fetch";
import { account, artifact, call, grant, liveSite, manager, sitesOff, sitesOn } from "./fixtures/sites-api";

const OLD = "https://old.example.dev", HOSTS = new Set(["old.example.dev", "www.example.dev"]);
const seen = async (body: string | Uint8Array, { path = "/", type = "text/html", status = 200, from = OLD, location = null as string | null } = {}) =>
  look({ status, type, location, noindex: false, body: typeof body === "string" ? new TextEncoder().encode(body) : body }, new URL(path, from), HOSTS);
const between = async (source: Parameters<typeof seen>, site: Parameters<typeof seen>, staging = false) => differences((await seen(...source)).seen, (await seen(site[0], { ...source[1], from: "https://www.example.dev", ...site[1] })).seen, staging).map(one => one.field);
const page = (head: string, body = "<h1>Hi</h1>") => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;

describe("two answers", () => {
  it("are the same when only the server's own part of the head differs", async () => {
    const old = page('<title>A</title>\n<link rel="canonical" href="https://old.example.dev/"><link rel="stylesheet" href="a.css">');
    const now = page('<title>A</title><link rel="stylesheet" href="a.css"><link rel="canonical" href="https://www.example.dev/"><meta property="og:title" content="A"><script type="application/ld+json">{}</script>');
    expect(await between([old], [now])).toEqual([]);
    expect(await between([page("<title>A</title>")], [now])).toEqual(["content"]);
  });
  it("differ in what a visitor or a search engine would miss", async () => {
    const old = page('<title>A</title><meta name="description" content="B"><link rel="canonical" href="/">');
    expect(await between([old], [page('<link rel="canonical" href="/other">')])).toEqual(["title", "description", "canonical"]);
    expect(await between([old], [old.replace("Hi", "Ho")])).toEqual(["content"]);
    expect(await between([old], [old.replace("<title>", '<meta name="robots" content="noindex"><title>')])).toEqual(["noindex"]);
    expect(await between([old], [old.replace("<title>", '<meta name="robots" content="noindex"><title>')], true)).toEqual([]);
    expect(await between([old], ["", { status: 404 }])).toEqual(["status"]);
    expect(await between(["x{}", { type: "text/css" }], ["x{}", { type: "text/plain" }])).toEqual(["type"]);
    expect(await between(["1", { type: "application/javascript; charset=utf-8" }], ["1", { type: "text/javascript" }])).toEqual([]);
    expect(await between(["", { status: 301, location: OLD + "/a?b=1" }], ["", { status: 301, location: "/a?b=1" }])).toEqual([]);
    expect(await between(["", { status: 301, location: OLD + "/a" }], ["", { status: 301, location: "https://elsewhere.example/a" }])).toEqual(["location"]);
  });
  it("compare what the server writes itself by its meaning", async () => {
    const map = (...pages: string[]) => `<urlset>${pages.map(one => `<url><loc>${one}</loc></url>`).join("")}</urlset>`, xml = { path: "/sitemap.xml", type: "application/xml" };
    expect(await between([map(OLD + "/", OLD + "/a&amp;b"), xml], [map("https://www.example.dev/a&amp;b", "https://www.example.dev/", "https://www.example.dev/new"), { type: "text/xml" }])).toEqual([]);
    expect(await between([map(OLD + "/", OLD + "/a"), xml], [map("https://www.example.dev/")])).toEqual(["content"]);
    const robots = { path: "/robots.txt", type: "text/plain" };
    expect(await between([`# Hi\nUser-agent: *\nAllow: /\nSitemap: ${OLD}/sitemap.xml`, robots], ["User-agent: *\nAllow: /\n\nsitemap: https://www.example.dev/sitemap.xml\n"])).toEqual([]);
    expect(await between(["User-agent: *\nDisallow: /a", robots], ["User-agent: *\nAllow: /"])).toEqual(["content"]);
    expect(await between(["User-agent: *\nDisallow: /a", robots], ["", { status: 404 }], true)).toEqual([]);
  });
  it("lead to every address of the same website", async () => {
    const { links } = await seen(page('<link rel="canonical" href="/c"><link rel="stylesheet" href="s.css?v=1">', '<a href="a#x">a</a><a href="mailto:a@b.c">m</a><a href="https://elsewhere.example/">e</a><img src="/i.png" srcset="/i.png 1x, /i2.png 2x"><iframe src="/f"></iframe>'), { path: "/blog/one" });
    expect(links).toEqual(["/blog/s.css?v=1", "/blog/a", "/i.png", "/i2.png", "/f"]);
    expect((await seen("a{b:url( '/x.woff2' )} c{d:url(y.png)}", { type: "text/css", path: "/css/a.css" })).links).toEqual(["/x.woff2", "/css/y.png"]);
  });
});

describe("the operation", () => {
  let asked: string[] = [];
  beforeEach(() => {
    sitesOn();
    asked = [];
    __setSafeFetchTransportForTests({ lookup: async host => [{ address: host.startsWith("inner") ? "10.0.0.1" : "93.184.215.14" }], fetch: async address => {
      const { pathname } = new URL(address), number = Number(pathname.slice(1) || 0);
      asked.push(pathname.startsWith("//") ? address : pathname);
      if (pathname === "/away") return new Response(null, { status: 302, headers: { Location: "/there" } });
      if (pathname === "/large") return new Response(new Uint8Array(17 * 1024 * 1024));
      return new Response([1, 2, 3].map(step => `<a href="/${number * 3 + step}">`).join(""), { headers: { "Content-Type": "text/html" } });
    } });
  });
  afterEach(async () => { __setSafeFetchTransportForTests(null); await sitesOff(); });

  it("looks at 500 addresses at most and follows no redirect", async () => {
    const site = await liveSite(await account(), { "public/index.html": "<h1>Hi</h1>" }), at = site.at + "/site/compare";
    const found = await site.ask("POST", at, { source: OLD });
    expect([found.checked, found.pages.length, found.hint]).toEqual([500, 500, expect.stringContaining("500")]);
    asked = [];
    const some = await site.ask("POST", at, { source: OLD, paths: ["/away", "/large"] });
    expect(some.pages).toMatchObject([{ path: "/away", status: 302, location: "/there" }]);
    expect(some.failed).toMatchObject([{ path: "/large", message: expect.stringContaining("too large") }]);
    expect(asked).toEqual(["/away", "/large"]);
  });
  it("has an end for every page and for every account", async () => {
    const site = await liveSite(await account(), { "public/index.html": "<h1>Hi</h1>" }), person = await account(), theirs = await artifact(person), long = "a".repeat(1_000_000);
    let go = () => {}; const gate = new Promise<void>(done => { go = done; });
    __setSafeFetchTransportForTests({ lookup: async () => [{ address: "93.184.215.14" }], fetch: async () => { await gate; return new Response(`<title>${long}</title><meta name="description" content="${long}"><a href="/${long}">a</a><a href="${OLD}//two">b</a>`, { headers: { "Content-Type": "text/html" } }); } });
    const ask = (token: string, slug: string) => call(token, "POST", `/api/v1/artifacts/${slug}/site/compare`, { source: OLD }), first = ask(site.token, site.slug);
    const { token } = await grant(await manager(person), { scopes: ["sites:write"], artifacts: [theirs.slug] });
    await vi.waitFor(async () => expect((await ask(site.token, site.slug)).json.code).toBe("compare_running"));
    const second = ask(token, theirs.slug);
    go();
    const { status, text, json } = await first;
    expect([status, text.length < 20_000, json.pages.map((one: { path: string }) => one.path)]).toEqual([200, true, ["/", "//two", "/robots.txt", "/sitemap.xml"]]);
    expect((await second).status).toBe(200);
  });
  it("asks only public websites, for host names of the site, with the right scope", async () => {
    const owner = await account(), site = await liveSite(owner, { "public/index.html": "<h1>Hi</h1>" }), at = site.at + "/site/compare";
    const code = async (body: object, token = site.token) => { const { status, json } = await call(token, "POST", at, body); return `${status} ${json.code}`; };
    for (const source of ["http://old.example.dev", OLD + "/path", "https://user:word@old.example.dev", "file:///etc/passwd"]) expect(await code({ source })).toBe("422 invalid_source");
    expect(await code({ source: OLD, paths: ["none"] })).toBe("400 invalid_input");
    expect(await code({ source: OLD, hostname: "other.example.dev" })).toBe("404 not_found");
    expect(await code({ source: OLD }, (await grant(site.managing, { scopes: ["sites:publish"], artifacts: [site.slug] })).token)).toBe("403 insufficient_scope");
    expect(await code({ source: OLD }, (await grant(await manager(await account()), { scopes: ["sites:write"] })).token)).toBe("404 not_found");
    expect(asked).toEqual([]);
    await site.ask("POST", at, { source: OLD, paths: ["//elsewhere.example/"] });
    expect(asked).toEqual([OLD + "//elsewhere.example/"]);
    expect((await site.ask("POST", at, { source: "https://inner.example.dev", paths: ["/"] })).failed).toMatchObject([{ path: "/", message: expect.stringContaining("public HTTPS") }]);
  });
});
