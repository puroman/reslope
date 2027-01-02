import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { jsonSchema, pattern, ambiguous, policyOf, readRules, resolve, slashed, staticPages, type Answer } from "@reslope/sites";

const files = ["public/index.html", "public/neon-reaper.html", "public/_assets/app.css", "public/docs/index.html", "public/app/previews/one/index.html", "public/.nojekyll", "public/style.css",
  "templates/list.html", "templates/article.html", "templates/404.html", "reslope.site.json", "secret.txt"];
const posts = { public: true, publicFields: ["slug", "title", "tags", "publishedAt"], fields: { slug: { type: "slug", required: true }, title: { type: "string" }, tags: { type: "strings" }, notes: { type: "string" } } };
const read = (rules: object, extra: string[] = []) => readRules(JSON.stringify({ schemaVersion: 1, ...rules }), [...files, ...extra], "app.example.org");
const good = (rules: object, extra?: string[]) => {
  const result = read(rules, extra);
  if ("issues" in result) throw new Error(JSON.stringify(result.issues));
  return result.rules;
};
const problems = (rules: object, extra?: string[]) => { const result = read(rules, extra); return "issues" in result ? result.issues.map(({ field, message }) => `${field}: ${message}`) : []; };
const open = (rules: ReturnType<typeof good>, path: string) => resolve(rules, path) as Answer & Record<string, unknown>;

test("the published schema is the one that the server uses", () => {
  expect(JSON.parse(readFileSync("packages/sites/schemas/reslope.site.v1.json", "utf8"))).toEqual(JSON.parse(JSON.stringify(jsonSchema())));
});

describe("rules", () => {
  test("a version without the file serves its public folder", () => {
    const result = readRules(null, files);
    if ("issues" in result) throw new Error("refused");
    expect(resolve(result.rules, "/")).toMatchObject({ kind: "file", file: "public/index.html" });
    expect(resolve(result.rules, "/secret.txt")).toEqual({ kind: "missing" });
    expect(staticPages(result.rules)).toEqual(["/", "/app/previews/one", "/docs", "/neon-reaper.html"]);
  });
  test("an unknown version, field or broken file is refused with the name of the field", () => {
    expect(readRules("{", files)).toMatchObject({ issues: [{ field: "" }] });
    expect(readRules("{}", files)).toMatchObject({ issues: [{ field: "schemaVersion" }] });
    expect(problems({ schemaVersion: 2 })[0]).toMatch(/^schemaVersion:/);
    expect(problems({ sites: {} })[0]).toMatch(/sites/);
    expect(problems({ headers: { "Set-Cookie": "a=b" } })[0]).toMatch(/^headers:.*Set-Cookie/);
    expect(problems({ cache: { html: 301 } })[0]).toMatch(/^cache.html:/);
  });
  test.each<[string, object, RegExp]>([
    ["two targets", { routes: [{ path: "/", file: "public/index.html", template: "templates/list.html" }] }, /routes.0: needs exactly one/],
    ["a missing file", { routes: [{ path: "/", file: "public/nope.html" }] }, /routes.0.file: The version has no file/],
    ["a file outside the version", { routes: [{ path: "/x", file: "../x.html" }] }, /routes.0.file/],
    ["the rules themselves", { routes: [{ path: "/x", file: "reslope.site.json" }] }, /routes.0.file/],
    ["the whole version as static root", { static: { root: "." } }, /static.root/],
    ["a word of Reslope", { routes: [{ path: "/api/x", file: "public/index.html" }] }, /keeps for itself/],
    ["the address of the media store", { routes: [{ path: "/_media/x", file: "public/index.html" }] }, /keeps for itself/],
    ["the same route twice", { routes: [{ path: "/a", file: "public/index.html" }, { path: "/a/", file: "public/index.html" }] }, /match the same addresses/],
    ["a star in the middle", { gone: ["/a/*/b"] }, /gone.0: .*only as the last part/],
    ["a private collection", { collections: { posts: { ...posts, public: false } }, routes: [{ path: "/b", template: "templates/list.html", collection: "posts" }] }, /must be a public collection/],
    ["a collection named like a method", { routes: [{ path: "/b", template: "templates/list.html", collection: "constructor" }] }, /must be a public collection/],
    ["a private field", { collections: { posts }, routes: [{ path: "/b", template: "templates/list.html", collection: "posts", orderBy: ["notes", "asc"] }] }, /"notes" must be a public field/],
    ["a status filter", { collections: { posts }, routes: [{ path: "/b", template: "templates/list.html", collection: "posts", filter: { field: "status", op: "eq", value: "draft" } }] }, /must be a public field/],
    ["a name that nothing uses", { collections: { posts }, routes: [{ path: "/b/:x/:slug", template: "templates/list.html", collection: "posts", lookup: "slug" }] }, /:x is used by neither/],
    ["a generated file that exists", {}, /seo.sitemap: The version also has the file public\/sitemap.xml/],
    ["an inline script", { csp: { "script-src": ["'unsafe-inline'"] } }, /csp.script-src/],
    ["every host for scripts", { csp: { "script-src": ["https:"] } }, /csp.script-src/],
    ["another directive", { csp: { "frame-ancestors": ["*"] } }, /csp/],
    ["the app as a source", { csp: { "connect-src": ["https://*.example.org"] } }, /covers the address of Reslope/],
    ["a line break in a header", { headers: { "Permissions-Policy": "camera=()\r\nSet-Cookie: a=b" } }, /Permissions-Policy/],
  ])("refuses %s", (name, rules, message) => {
    expect(problems(rules, name.startsWith("a generated") ? ["public/sitemap.xml"] : []).join("\n")).toMatch(message);
  });
  test("accepts the example of the documentation", () => {
    const example = readFileSync("test/fixtures/reslope.site.json", "utf8");
    const result = readRules(example, files, "artifacts.reslope.dev");
    expect(result).not.toHaveProperty("issues");
  });
});

test("an address never has two answers", () => {
  const clash = (a: string, b: string) => ambiguous(pattern(a) as never, pattern(b) as never);
  expect(clash("/:a/b", "/a/:b")).toBe(true);
  expect(clash("/:a", "/:b")).toBe(true);
  expect(clash("/blog/*", "/:x/y")).toBe(true);
  expect(clash("/blog/*", "/*")).toBe(false);
  expect(clash("/blog/:x", "/blog/tag")).toBe(false);
  expect(clash("/blog/:x", "/blog/tag/:x")).toBe(false);
  expect(clash("/blog/*", "/blog")).toBe(false);
});

describe("addresses", () => {
  const rules = good({
    site: { preserveTrailingSlash: ["/app/previews/*"] }, collections: { posts },
    routes: [
      { path: "/blog", template: "templates/list.html", collection: "posts" }, { path: "/blog/:slug", template: "templates/article.html", collection: "posts", lookup: "slug" },
      { path: "/blog/tag/:tag", template: "templates/list.html", collection: "posts", filter: { field: "tags", op: "array-contains", value: ":tag" } },
      { path: "/_assets/*", dir: "public/_assets", cache: "immutable" }, { path: "/blog/about", file: "public/style.css" },
    ],
    redirects: [{ from: "/index.html", to: "/" }, { from: "/news/*", to: "/blog/*", status: 308 }, { from: "/a", to: "/b", status: 302 }, { from: "/b", to: "/blog/?from=b" }, { from: "/out/:x", to: "https://else.example/:x" }],
    redirectHosts: ["else.example"], gone: ["/old", "/old/*"], seo: { rss: [{ path: "/blog/rss.xml", collection: "posts" }] },
  });
  test.each<[string, object]>([
    ["/", { kind: "file", file: "public/index.html" }], ["/neon-reaper.html", { kind: "file", file: "public/neon-reaper.html" }],
    ["/index.html", { kind: "redirect", to: "/", status: 301 }], ["/news/one", { kind: "redirect", to: "/blog/one", status: 308 }],
    ["/a", { kind: "redirect", to: "/blog?from=b", status: 302 }], ["/out/x y", { kind: "redirect", to: "https://else.example/x%20y", status: 301 }],
    ["/blog", { kind: "template", template: "templates/list.html" }], ["/blog/", { kind: "redirect", to: "/blog", status: 301 }],
    ["/blog/hello", { kind: "template", params: { slug: "hello" } }], ["/blog/about", { kind: "file", file: "public/style.css" }], ["/blog/tag/web", { kind: "template", params: { tag: "web" } }],
    ["/_assets/app.css", { kind: "file", file: "public/_assets/app.css", immutable: true }], ["/_assets/none.css", { kind: "missing" }],
    ["/docs", { kind: "file", file: "public/docs/index.html" }], ["/docs/", { kind: "redirect", to: "/docs" }],
    ["/app/previews/one", { kind: "redirect", to: "/app/previews/one/" }], ["/app/previews/one/", { kind: "file", file: "public/app/previews/one/index.html" }],
    ["/old", { kind: "gone" }], ["/old/x/y", { kind: "gone" }], ["/sitemap.xml", { kind: "sitemap" }], ["/sitemap-2.xml", { kind: "sitemap" }], ["/robots.txt", { kind: "robots" }], ["/blog/rss.xml", { kind: "feed", index: 0 }],
    ["/templates/list.html", { kind: "missing" }], ["/reslope.site.json", { kind: "missing" }], ["/secret.txt", { kind: "missing" }], ["/public/index.html", { kind: "missing" }], ["/nope", { kind: "missing" }],
  ])("%s", (path, answer) => expect(open(rules, path)).toMatchObject(answer));

  test("the slash at the end follows the rules", () => {
    const always = good({ site: { trailingSlash: "always" } }), ignore = good({ site: { trailingSlash: "ignore" } });
    expect(["/", "/docs", "/docs/", "/style.css"].map(path => slashed(always, path))).toEqual([null, "/docs/", null, null]);
    expect(["/", "/docs", "/docs/", "/x/", "/x"].map(path => slashed(ignore, path))).toEqual([null, "/docs/", null, null, null]);
    expect(staticPages(always)).toContain("/docs/");
  });
  test("a loop is refused, also one that goes through the slash", () => {
    for (const redirects of [[{ from: "/a", to: "/a" }], [{ from: "/a", to: "/a/" }], [{ from: "/a", to: "/b" }, { from: "/b", to: "/a" }], [{ from: "/a/*", to: "/a/b/*" }]]) {
      expect(problems({ redirects }).join(), JSON.stringify(redirects)).toMatch(/leads back to itself/);
    }
    expect(problems({ redirects: [{ from: "/a", to: "https://evil.example/" }] }).join()).toMatch(/redirectHosts/);
    for (const to of ["//evil.example", "http://else.example/", "https://x@else.example/", "/\\evil.example", "https://:x/"]) {
      expect(problems({ redirectHosts: ["else.example", "evil.example"], redirects: [{ from: "/a/:x", to }] }).join(), to).toMatch(/redirects.0.to/);
    }
  });
  test("a value from the address cannot leave its place in the target", () => {
    expect(open(rules, "/out/a?b#c")).toMatchObject({ to: "https://else.example/a%3Fb%23c" });
    expect(open(rules, "/news/a?b")).toMatchObject({ to: "/blog/a%3Fb" });
  });
});

test("the policy keeps its fixed parts and never reaches the app", () => {
  expect(policyOf({}, { app: "app.example.org" })).toBe("default-src 'self'; form-action 'none'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; worker-src 'none'");
  // The app can move after the version was made, so the answer leaves its address out as well.
  expect(policyOf({ "connect-src": ["https://app.example.org/x"], "img-src": ["https://*.example.org", "data:"] }, { app: "app.example.org" })).toMatch(/connect-src 'none'; img-src data:;/);
  expect(policyOf({}, { app: "app.example.org", styles: ["'sha256-x'"] })).toContain("style-src 'self' 'sha256-x'");
});
