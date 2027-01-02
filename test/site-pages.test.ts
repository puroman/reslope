import { describe, expect, test } from "vitest";
import { checkTemplates, readRules, serve, starter, type Source, type Visit } from "@reslope/sites";
import type { PublicRecord, RecordQuery } from "@reslope/contracts/hosted-sites";

const at = (day: number) => new Date(Date.UTC(2026, 4, day)).toISOString();
const post = (id: string, data: Record<string, unknown>, more: Partial<PublicRecord> = {}): PublicRecord => {
  const slug = String(data.slug ?? id);
  return { id, collection: "posts", slug, locale: "en", data: { slug, title: id, ...data }, createdAt: at(1), updatedAt: at(3), publishedAt: at(2), translations: [{ locale: more.locale ?? "en", slug }], ...more };
};
const collections = (more = {}) => ({ posts: { public: true, publicFields: ["slug", "title", "description", "body", "image", "tags", "author", "seo"], fields: {
  slug: { type: "slug", required: true }, title: { type: "string" }, description: { type: "string" }, body: { type: "markdown" }, image: { type: "asset" }, tags: { type: "strings" }, author: { type: "string" },
  seo: { type: "object", fields: { title: { type: "string" }, noindex: { type: "boolean" }, canonical: { type: "url" } } },
}, ...more } });
const routes = [
  { path: "/", file: "public/index.html" },
  { path: "/blog", template: "t/list.html", collection: "posts", orderBy: ["publishedAt", "desc"], pagination: { pageSize: 2 }, title: "Blog" },
  { path: "/blog/:slug", template: "t/article.html", collection: "posts", lookup: "slug", schemaType: "BlogPosting" },
  { path: "/blog/tag/:tag", template: "t/list.html", collection: "posts", filter: { field: "tags", op: "array-contains", value: ":tag" }, title: "About :tag" },
];
const files: Record<string, string> = {
  "public/index.html": "<!doctype html>\n<html><head><meta charset=utf-8><title>Old</title><meta name=\"description\" content=\"My words\"><link rel=\"icon\" href=\"/i.png\"></head><body><h1>Home</h1></body></html>",
  "t/list.html": "<html lang=\"{{ page.lang }}\"><head>{{ seo }}</head><body>{% for one in records %}<a href=\"{{ one.url }}\">{{ one.title }}</a>{% endfor %}|{{ pagination.page }}/{{ pagination.pages }}|{{ pagination.next }}|{{ pagination.previous }}</body></html>",
  "t/article.html": "<html><head></head><body><h1>{{ record.title }}</h1>{{ record.body | markdown }}</body></html>",
};
/** A site with its published records, asked as the web process asks. */
function site(rules: object, records: PublicRecord[] = [], more: Record<string, string> = {}, origin: Partial<Visit> = {}) {
  const all = { ...files, ...more }, read = readRules(JSON.stringify({ schemaVersion: 1, site: { name: "Acme", description: "About us", language: "en" }, collections: collections(), routes, ...rules }), Object.keys(all), "app.example.org"), asked: RecordQuery[] = [];
  if ("issues" in read) throw new Error(JSON.stringify(read.issues));
  const source: Source = {
    file: async path => path in all ? new TextEncoder().encode(all[path]) : null, modified: at(1),
    async records(query) {
      asked.push(query);
      const found = records.filter(one => one.collection === query.collection && (query.slug === undefined || one.slug === query.slug) && (!query.locale || one.locale === query.locale)
        && (!query.filter || (query.filter.op === "eq" ? one.data[query.filter.field] === query.filter.value : (one.data[query.filter.field] as unknown[] | undefined)?.includes(query.filter.value))));
      return { items: found.slice(query.offset, query.offset + query.limit), total: found.length, ...(query.slug === "old" && { moved: "new" }), media: { med_1: { id: "med_1", url: "/_media/aa/a.png", type: "image/png", width: 1200, height: 600, alt: "A street", variants: [{ url: "/_media/aa/a-480.webp", width: 480, height: 240 }] } } };
    },
  };
  const visit = async (target: string, more: Partial<Visit> = {}) => {
    const page = await serve(read.rules, source, { target, app: "app.example.org", host: "www.example.com", noindex: false, ...origin, ...more });
    return { ...page, text: page.body ? new TextDecoder().decode(page.body) : "" };
  };
  return { visit, asked, rules: read.rules, source };
}
const render = async (template: string, record: Record<string, unknown> = {}, more = {}) => (await site({}, [post("a", record)], { "t/article.html": template, ...more }).visit("/blog/a")).text.replace(/^[\s\S]*<!-- -->/, "");
const refusal = async (template: string, more: Record<string, string> = {}) => { const { rules, source } = site({}, [], { "t/article.html": template, ...more }); return (await checkTemplates(rules, source.file)).map(one => one.message).join(" "); };
const evil = `"'><script>alert(1)</script>`, body = (html: string) => "<!-- -->" + html;

describe("a value in a template", () => {
  test.each<[string, string, string, string]>([
    ["text", "<p>{{ record.title }}</p>", evil, "<p>&quot;&#39;&gt;&lt;script&gt;alert(1)&lt;/script&gt;</p>"],
    ["an attribute", '<p title="{{ record.title }}">', evil, '<p title="&quot;&#39;&gt;&lt;script&gt;alert(1)&lt;/script&gt;">'],
    ["a title", "<b><title>{{ record.title }}</title></b>", "</title><script>", "<b><title>&lt;/title&gt;&lt;script&gt;</title></b>"],
    ["an address that runs code", '<a href="{{ record.title }}">', "javascript:alert(1)", '<a href="">'],
    ["an address that hides what it runs", '<a href="{{ record.title }}">', " java\nscript:alert(1)", '<a href="">'],
    ["an address with data", '<img src="{{ record.title }}">', "data:text/html,x", '<img src="">'],
    ["an address of another site", '<a href="{{ record.title }}">', "https://a.example/?a=1&b=2", '<a href="https://a.example/?a=1&amp;b=2">'],
    ["the end of an address", '<a href="/{{ record.title }}">', "//evil.example", '<a href="/evil.example">'],
    ["JSON in a page", '<p></p><script type="application/json">{"a":{{ record.title }},"b":{{ record.title | json }}}</script>', "</script><b>", '<p></p><script type="application/json">{"a":"\\u003c/script\\u003e\\u003cb\\u003e","b":"\\u003c/script\\u003e\\u003cb\\u003e"}</script>'],
    ["Markdown in an attribute", '<p title="{{ record.title | markdown }}">', '"', '<p title="&lt;p&gt;&quot;&lt;/p&gt;\n">'],
    ["a class that is there sometimes", '<p{% if record.title %} class="on"{% endif %} id="{{ record.title }}">', '"', '<p class="on" id="&quot;">'],
    ["a value that was changed first", "{{ record.title | append: '<i>' | upcase }}", "<b>", "&lt;B&gt;&lt;I&gt;"],
    ["a property that every object has", "{{ record.constructor }}{{ record.__proto__ }}{{ record.toString }}", "a", ""],
  ])("is safe in %s", async (_, template, title, expected) => expect(await render(body(template), { title })).toBe(expected));

  test.each<[string, string, RegExp]>([
    ["a script", "<script>{{ record.title }}</script>", /line 1: A value cannot be used in a script/], ["a module", '<script type="module">{{ record.title }}</script>', /in a script/], ["a style", "<style>{{ record.title }}</style>", /in a style/],
    ["an event", '<a onclick="{{ record.title }}">', /onclick/], ["a style attribute", '<a style="{{ record.title }}">', /attribute style/], ["a frame", '<iframe srcdoc="{{ record.title }}">', /srcdoc/],
    ["no quotes", "<a href={{ record.url }}>", /quotes/], ["a tag", "<{{ record.title }}>", /not here/], ["a name", "<a {{ record.title }}>", /not here/], ["a comment", "<!-- {{ record.title }} -->", /not here/],
    ["the source of a script", '<script src="{{ record.title }}"></script>', /what <script> loads/], ["two values in one address", '<a href="{{ a }}{{ b }}">', /append/], ["a link that runs code", '<a href="javascript:{{ a }}">', /run code/],
    ["a name made of parts", '<a {% if a %}on{% endif %}click="{{ b }}">', /space/], ["an attribute that opens in a branch", '<a {% if a %}title="{% endif %}{{ b }}">', /same HTML/], ["a tag that opens in a branch", "{% if a %}<script>{% endif %}{{ b }}", /same HTML/],
    ["quotes that a loop leaves open", '{% for a in b %}<a title="{% endfor %}', /same HTML/], ["a loop left in a tag", '{% for a in b %}<a title="{% break %}">{% endfor %}', /outside of any tag/],
  ])("is refused in %s", async (_, template, message) => expect(await refusal(template)).toMatch(message));

  test("reads Markdown without code, frames, styles and other schemes", async () => {
    const source = `# Hi & bye\n\n<script>alert(1)</script>\n\n<img src=x onerror=alert(1)><iframe src="https://a.example"></iframe><b style="color:red" onclick="a()">bold</b>\n\n[bad](javascript:alert(1)) [good](https://a.example) [mail](mailto:a@a.example) [other](//a.example)\n\n![Mine](med_1)\n![](/img/a.png)\n![none](med_2)\n\n\`\`\`js\na < b\n\`\`\`\n\n- [x] done\n\n<form action="/x"><input name="password"></form>`;
    const text = await render(body("{{ record.body | markdown }}"), { body: source });
    expect(text).toContain("<h1>Hi &amp; bye</h1>");
    expect(text).toContain('<a href="https://a.example">good</a>');
    expect(text).toContain('<img src="/_media/aa/a.png" srcset="/_media/aa/a-480.webp 480w, /_media/aa/a.png 1200w"');
    expect(text).toMatch(/alt="Mine"/);
    expect(text).toContain('<code class="language-js">a &lt; b');
    expect(text).toContain('type="checkbox"');
    expect(text).not.toMatch(/script|onerror|onclick|iframe|style=|<form|password|med_|"\/\/a/i);
  });
  test("shows a picture with its sizes", async () => {
    expect(await render(body('{{ record.image | picture: "50vw" }}{{ record.image | media_url }}{% assign m = record.image | media %}{{ m.width }}'), { image: "med_1" }))
      .toBe('<img src="/_media/aa/a.png" srcset="/_media/aa/a-480.webp 480w, /_media/aa/a.png 1200w" sizes="50vw" alt="A street" width="1200" height="600" loading="lazy" decoding="async">/_media/aa/a.png1200');
    expect(await render(body("{{ record.image | picture }}"), { image: "med_2" })).toBe("");
  });
});

describe("a template", () => {
  test("has parts, which get only what they are given", async () => {
    expect(await render(body('{% render "t/part.html", name: record.title %}'), { title: "<b>" }, { "t/part.html": "[{{ name }}{{ record.title }}]" })).toBe("[&lt;b&gt;]");
  });
  test.each<[string, string, Record<string, string>, RegExp]>([
    ["itself", '{% render "t/article.html" %}', {}, /renders itself/], ["a circle", '{% render "t/a.html" %}', { "t/a.html": '{% render "t/b.html" %}', "t/b.html": '{% render "t/a.html" %}' }, /renders itself/],
    ["a file that is not there", '{% render "t/none.html" %}', {}, /no file t\/none.html/], ["a file outside", '{% render "../secret" %}', {}, /no file/], ["a name from a value", "{% render record.title %}", {}, /in quotes/],
    ["half a tag", '{% render "t/a.html" %}', { "t/a.html": '<a title="' }, /close every tag/], ["something inside a tag", '<a title="{% render "t/a.html" %}">', { "t/a.html": "x" }, /only be used in text/],
  ])("cannot render %s", async (_, template, more, message) => expect(await refusal(template, more)).toMatch(message));
  test("has no other tags and filters, and says where a fault is", async () => {
    expect(await refusal("<p>\n\n{% include 'x' %}")).toMatch(/^t\/article.html, line 3: .*include/);
    expect(await refusal("{{ record.title | raw }}")).toMatch(/undefined filter: raw/);
    expect(await refusal("{% if a %}")).toMatch(/not closed/);
    expect(await refusal("x".repeat(300_000))).toMatch(/256 KB/);
  });
  test("ends when it takes too much", async () => {
    await expect(render("{% for a in (1..1000) %}{% for b in (1..1000) %}{% endfor %}{% endfor %}")).rejects.toThrow(/turns/);
    await expect(render("{% for a in (1..900000000) %}{% endfor %}")).rejects.toThrow(/limit/);
    await expect(render("{% for a in (1..1000) %}{{ record.body }}{% endfor %}", { body: "x".repeat(10_000) })).rejects.toThrow(/5 MB/);
  });
  test("reads other collections and writes dates in the language of the page", async () => {
    const pages = site({ site: { name: "Acme", language: "de" } }, [post("a", {}, { locale: "de" })], { "t/article.html": body('{{ record.publishedAt | date: "%-d. %B %Y" }}{% for one in collections.posts limit: 1 %} {{ one.url }}{% endfor %}{{ collections.private.size }}') });
    expect((await pages.visit("/blog/a")).text).toMatch(/2\. Mai 2026 \/blog\/a0$/);
  });
  test("renders a page with 100 records in well under a second", async () => {
    const pages = site({ routes: [{ path: "/blog", template: "t/list.html", collection: "posts" }] }, Array.from({ length: 100 }, (_, index) => post(`p${index}`, { body: "**x** ".repeat(500) })), { "t/list.html": "{{ seo }}{% for one in records %}<a href=\"{{ one.url }}\">{{ one.title }}</a>{{ one.body | truncate: 80 }}{% endfor %}" });
    await pages.visit("/blog");
    const start = performance.now();
    for (let turn = 0; turn < 5; turn++) expect((await pages.visit("/blog")).status).toBe(200);
    expect((performance.now() - start) / 5).toBeLessThan(200);
  });
});

describe("the page of a record", () => {
  const record = post("a", { title: "Hi & bye", description: "Short", image: "med_1", author: "Ann", body: "x" });
  test("has one set of tags", async () => {
    const page = await site({}, [record]).visit("/blog/a");
    for (const tag of ['<html lang="en">', "<title>Hi &amp; bye · Acme</title>", '<meta name="description" content="Short">', '<link rel="canonical" href="https://www.example.com/blog/a">', '<meta property="og:title" content="Hi &amp; bye">', '<meta property="og:image" content="https://www.example.com/_media/aa/a.png">',
      '<meta property="og:image:alt" content="A street">', '<meta property="article:published_time" content="2026-05-02T00:00:00.000Z">', '<meta name="twitter:card" content="summary_large_image">']) expect(page.text.split(tag)).toHaveLength(2);
    const [article, trail] = [...page.text.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map(found => JSON.parse(found[1]));
    expect(article).toMatchObject({ "@type": "BlogPosting", headline: "Hi & bye", datePublished: at(2), dateModified: at(3), author: { name: "Ann" }, mainEntityOfPage: "https://www.example.com/blog/a" });
    expect(trail.itemListElement.map((one: { name: string }) => one.name)).toEqual(["Acme", "Blog", "Hi & bye"]);
    expect([page.status, page.headers["Cache-Control"], page.headers["X-Robots-Tag"]]).toEqual([200, "public, max-age=0, no-cache", undefined]);
  });
  test("prefers the words for search engines, and refuses a main address that is not https", async () => {
    const shown = (seo: object) => site({}, [post("a", { title: "T", seo })]).visit("/blog/a");
    expect((await shown({ title: "Found", canonical: "https://other.example/a" })).text).toMatch(/<title>Found · Acme<\/title>[\s\S]*canonical" href="https:\/\/other.example\/a"/);
    expect((await shown({ canonical: "/a" })).text).toContain('canonical" href="https://www.example.com/blog/a"');
    const hidden = await shown({ noindex: true });
    expect([hidden.headers["X-Robots-Tag"], hidden.text.includes('<meta name="robots" content="noindex">')]).toEqual(["noindex", true]);
  });
  test("moves with its slug, and is gone with its record", async () => {
    const { visit } = site({ notFound: { template: "t/404.html" }, gone: ["/gone"] }, [], { "t/404.html": "{{ seo }}{{ page.status }}" });
    expect(await visit("/blog/old")).toMatchObject({ status: 301, headers: { Location: "/blog/new" } });
    const missing = await visit("/blog/none");
    expect([missing.status, missing.text.slice(-3), missing.headers["Cache-Control"], missing.headers["X-Robots-Tag"]]).toEqual([404, "404", "no-store", "noindex"]);
    expect((await visit("/gone")).text).toMatch(/410$/);
  });
});

describe("a list", () => {
  const records = ["a", "b", "c", "d", "e"].map(id => post(id, { tags: id < "c" ? ["x y"] : [] }));
  test("has pages with addresses of their own", async () => {
    const { visit } = site({}, records);
    expect((await visit("/blog")).text).toContain("|1/3|/blog?page=2||".slice(0, -1));
    const second = await visit("/blog?page=2");
    expect(second.text).toContain("|2/3|/blog?page=3|/blog");
    expect(second.text).toContain('canonical" href="https://www.example.com/blog?page=2"');
    expect(await visit("/blog?page=1")).toMatchObject({ status: 301, headers: { Location: "/blog" } });
    for (const page of ["4", "0", "x", "-1", "1001"]) expect((await visit(`/blog?page=${page}`)).status).toBe(404);
  });
  test("follows the part of the address that it filters by", async () => {
    const { visit, asked } = site({}, records), page = await visit("/blog/tag/x%20y");
    expect(page.text).toMatch(/<title>About x y · Acme<\/title>/);
    expect(page.text).toContain(">a</a>");
    expect(page.text).not.toContain(">c</a>");
    expect(asked[0]).toMatchObject({ filter: { field: "tags", op: "array-contains", value: "x y" }, limit: 100 });
  });
});

describe("a page that is a file", () => {
  test("keeps its words and gets what is missing, once", async () => {
    const page = await site({}).visit("/");
    expect(page.text.match(/<title>/g)).toHaveLength(1);
    expect(page.text).toMatch(/^<!doctype html>\n<html lang="en"><head><meta charset=utf-8><link rel="icon" href="\/i.png"><title>Old<\/title>\n<meta name="description" content="My words">/);
    expect(page.text).toContain('"@type":"WebSite"');
    expect(page.text).toMatch(/<\/head><body><h1>Home<\/h1><\/body><\/html>$/);
  });
  test("follows its route, or stays as it is", async () => {
    expect((await site({ routes: [{ path: "/", file: "public/index.html", title: "New", description: "D" }] }).visit("/")).text).toMatch(/<title>New<\/title>\n<meta name="description" content="D">/);
    expect((await site({ routes: [{ path: "/", file: "public/index.html", preserveHead: true }] }).visit("/")).text).toBe(files["public/index.html"]);
  });
  test("can lack a head, and keeps its own description for search engines", async () => {
    const page = (html: string) => site({}, [], { "public/b.html": html }).visit("/b.html").then(one => one.text);
    expect(await page("<h1>x</h1>")).toMatch(/^<title>Acme<\/title>[\s\S]*<h1>x<\/h1>$/);
    const own = await page('<html lang="fr"><head><script type="application/ld+json">{"@type":"Product"}</script></head></html>');
    expect([own.match(/ld\+json/g)?.length, own.includes('lang="fr"')]).toEqual([1, true]);
  });
});

describe("what is made for search engines and feed readers", () => {
  const records = [post("a", { tags: ["x"] }), post("b", { seo: { noindex: true } }), post("c", { seo: { canonical: "https://other.example/c" } }), post("d", {}, { updatedAt: at(9) })];
  test("the sitemap lists what can be found, with its last change", async () => {
    const page = await site({ indexing: { noindex: ["/hidden.html"] } }, records, { "public/hidden.html": "x", "public/seen.html": "x" }).visit("/sitemap.xml");
    expect([...page.text.matchAll(/<loc>https:\/\/www.example.com(.*?)<\/loc><lastmod>(.{10})/g)].map(found => found.slice(1))).toEqual([
      ["/", "2026-05-01"], ["/blog", "2026-05-09"], ["/blog/a", "2026-05-03"], ["/blog/d", "2026-05-09"], ["/blog/tag/x", "2026-05-03"], ["/seen.html", "2026-05-01"]]);
    expect(page.headers["Content-Type"]).toBe("application/xml; charset=utf-8");
  });
  test("a large sitemap has parts", async () => {
    const many = Array.from({ length: 50_010 }, (_, index) => post(`p${index}`, {})), { visit } = site({}, many);
    expect((await visit("/sitemap.xml")).text.match(/<sitemap>/g)).toHaveLength(2);
    expect((await visit("/sitemap-1.xml")).text.match(/<url>/g)).toHaveLength(50_000);
    expect((await visit("/sitemap-3.xml")).status).toBe(404);
  });
  test("a test address is in no list", async () => {
    const { visit } = site({}, records), closed = { noindex: true };
    expect((await visit("/sitemap.xml", closed)).status).toBe(404);
    expect((await visit("/sitemap.xml", { ...closed, mirror: true })).text).toContain("https://www.example.com/blog/a");
    expect((await visit("/robots.txt", closed)).text).not.toContain("Sitemap");
    expect((await visit("/blog/a", closed)).headers["X-Robots-Tag"]).toBe("noindex, nofollow");
    expect((await visit("/robots.txt")).text).toBe("User-agent: *\nAllow: /\n\nSitemap: https://www.example.com/sitemap.xml\n");
  });
  test.each(["rss", "atom"])("the %s feed has the same records, escaped", async format => {
    const { visit } = site({ seo: { rss: [{ path: "/feed.xml", collection: "posts", limit: 3, format }] } }, [post("a", { title: "A & <b>", description: "D" }), ...records.slice(1)]), page = await visit("/feed.xml");
    expect(page.headers["Content-Type"]).toBe(`application/${format}+xml; charset=utf-8`);
    expect(page.text).toContain("<title>A &amp; &lt;b&gt;</title>");
    expect(page.text).toContain("https://www.example.com/blog/a");
    expect(page.text.match(/<(item|entry)>/g)).toHaveLength(3);
    expect((await visit("/blog")).text).toContain(`<link rel="alternate" type="application/${format}+xml" title="Acme" href="/feed.xml">`);
  });
  test("a collection can be read as JSON, if its rules say so", async () => {
    const { visit, asked } = site({ collections: collections({ json: "/posts.json" }) }, records), page = await visit("/posts.json?pageSize=2&page=2");
    expect(JSON.parse(page.text)).toMatchObject({ items: [{ id: "c", url: "https://www.example.com/blog/c" }, { id: "d" }], page: 2, pageSize: 2, total: 4, next: null, media: { med_1: { url: "https://www.example.com/_media/aa/a.png" } } });
    expect([page.headers["Access-Control-Allow-Origin"], page.headers["X-Robots-Tag"]]).toEqual(["*", "noindex"]);
    expect((await visit("/posts.json?pageSize=5000")).status).toBe(200);
    expect(asked.at(-1)!.limit).toBeLessThanOrEqual(100);
    expect((await visit("/posts.json?page=x")).status).toBe(404);
  });
});

describe("a site in several languages", () => {
  const locales = { default: "en", others: ["de", "pt-BR"], fallback: "en" };
  const both = [{ locale: "en", slug: "street" }, { locale: "de", slug: "strasse" }];
  const records = [post("a", { slug: "street" }, { translations: both }), post("b", { slug: "strasse", title: "Straße" }, { locale: "de", translations: both })];
  const { visit } = site({ site: { name: "Acme", locales }, routes: routes.slice(1, 3).map(route => ({ ...route, locales: true })) }, records);
  test("puts the language in front of every address but the main one", async () => {
    const german = await visit("/de/blog/strasse");
    expect(german.text).toMatch(/<html lang="de">/);
    for (const [lang, path] of [["en", "/blog/street"], ["de", "/de/blog/strasse"], ["x-default", "/blog/street"]]) expect(german.text).toContain(`<link rel="alternate" hreflang="${lang}" href="https://www.example.com${path}">`);
    expect(german.text).not.toContain('hreflang="pt-BR"');
    expect((await visit("/pt-BR/blog/street")).status).toBe(404);
  });
  test("lists a page in the sitemap once for each language that it is published in", async () => {
    expect([...(await visit("/sitemap.xml")).text.matchAll(/<loc>https:\/\/www.example.com(.*?)<\/loc>/g)].map(found => found[1])).toEqual(["/", "/blog", "/blog/street", "/de/blog", "/de/blog/strasse", "/pt-BR/blog"]);
  });
});

test.each(["page", "blog"] as const)("the %s to begin with is ready to publish", async kind => {
  const own = starter(kind, "Tom & <Co>"), rules = readRules(own["reslope.site.json"], Object.keys(own));
  if ("issues" in rules) throw new Error(JSON.stringify(rules.issues));
  const file = async (path: string) => own[path] === undefined ? null : new TextEncoder().encode(own[path]);
  expect(await checkTemplates(rules.rules, file)).toEqual([]);
  const text = async (target: string) => { const page = await serve(rules.rules, { file, records: async query => ({ items: [post("a", { body: "**Hi**", tags: ["a b"] })].filter(() => !query.slug || query.slug === "a"), total: 1 }) }, { target, app: "a.example", host: "b.example", noindex: false }); return [page.status, new TextDecoder().decode(page.body!)] as const; };
  expect((await text("/"))[1]).toContain("<title>Tom &amp; &lt;Co&gt;</title>");
  expect((await text("/nothing"))[0]).toBe(404);
  if (kind === "blog") expect((await text("/posts/a"))[1]).toMatch(/<strong>Hi<\/strong>[\s\S]*href="\/tags\/a%20b"/);
});
