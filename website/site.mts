/* `bun website/site.mts [folder]` makes `website/dist.site` from `website/dist`: the same pages as a site of Reslope, with a blog.
   The folder holds the website as it is published now. Files that only exist there come along, because nobody may lose an address.
   With `SITE=<folder>` the pages come from there and not from `website/dist`, such as the published website itself. */
import { createHash } from "node:crypto";
import { cpSync, existsSync, globSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const here = import.meta.dirname, dist = process.env.SITE ?? join(here, "dist"), made = join(here, "dist.site"), published = process.argv[2];
/** GitHub Pages needs the first two, and Reslope writes the others itself. */
const LEFT_OUT = new Set(["CNAME", ".nojekyll", "robots.txt", "sitemap.xml"]);
if (!existsSync(join(dist, "index.html"))) throw new Error(`${dist} has no index.html. Run \`bun run website\` first`);

const filesOf = (folder: string) => globSync("**/*", { cwd: folder }).concat(globSync(".*", { cwd: folder })).filter(path => statSync(join(folder, path)).isFile() && !path.startsWith(".git")).sort();
rmSync(made, { recursive: true, force: true });
const place = (from: string, to: string) => { mkdirSync(dirname(join(made, to)), { recursive: true }); cpSync(from, join(made, to)); };
const own = filesOf(dist), kept = published ? filesOf(published).filter(path => !own.includes(path)) : [];
for (const [folder, paths] of [[dist, own], [published, kept]] as const) for (const path of paths) if (!LEFT_OUT.has(path)) place(join(folder, path), "public/" + path);
if (!existsSync(join(made, "public/favicon.ico"))) place(join(here, "../public/favicon.ico"), "public/favicon.ico");
place(join(here, "../packages/sites/schemas/reslope.site.v1.json"), "public/schemas/reslope.site.v1.json");
place(join(here, "blog/blog.css"), "public/blog.css");
for (const name of ["top", "list", "post"]) place(join(here, "blog", name + ".html"), `templates/${name}.html`);

/** Scripts inside a page run only when the rules name their hash. A change of one without a new build stops it. */
const scripts = new Set<string>();
for (const path of filesOf(join(made, "public")).filter(path => path.endsWith(".html"))) {
  for (const [, attributes, code] of readFileSync(join(made, "public", path), "utf8").replaceAll("\r\n", "\n").matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (!/\bsrc\s*=|type\s*=\s*["']?application\/(?:ld\+)?json/i.test(attributes) && code) scripts.add(`'sha256-${createHash("sha256").update(code).digest("base64")}'`);
  }
}
/** GitHub Pages also answers without `.html`, and the server does not. */
const redirects = filesOf(join(made, "public")).filter(path => path.endsWith(".html") && !/(^|\/)index\.html$/.test(path)).map(path => ({ from: "/" + path.slice(0, -5), to: "/" + path }));
const text = (maxLength: number) => ({ type: "string", maxLength }), COUNTER = "https://clear.reslope.dev";
writeFileSync(join(made, "reslope.site.json"), JSON.stringify({
  $schema: "https://reslope.dev/schemas/reslope.site.v1.json", schemaVersion: 1,
  site: { name: "Reslope", canonicalHost: "reslope.dev", preserveTrailingSlash: ["/app", "/img"], language: "en", image: "/social.png" },
  collections: { posts: {
    public: true, publicFields: ["slug", "title", "description", "body", "image", "tags", "author", "publishedAt"],
    fields: {
      slug: { type: "slug", required: true }, title: { ...text(120), required: true }, description: text(200), body: { type: "markdown", required: true },
      image: { type: "asset" }, tags: { type: "strings" }, author: text(120), notes: { type: "string", description: "For the people who write. Visitors never get it." },
    },
  } },
  routes: [
    { path: "/blog", template: "templates/list.html", collection: "posts", orderBy: ["publishedAt", "desc"], pagination: { pageSize: 20 }, title: "Blog", description: "News and guides about Reslope." },
    { path: "/blog/:slug", template: "templates/post.html", collection: "posts", lookup: "slug", schemaType: "BlogPosting" },
  ],
  redirects,
  // The apps in the frames and the artifacts in them are parts of a page, and nobody should find them by themselves.
  indexing: { noindex: ["/app/*", "/traffic.html"] },
  csp: {
    "default-src": ["'self'"], "script-src": ["'self'", COUNTER, ...scripts], "connect-src": ["'self'", COUNTER],
    // The page and the example artifacts set styles on single elements, which no hash can allow.
    "style-src": ["'self'", "'unsafe-inline'"], "img-src": ["'self'", "data:", "blob:"], "font-src": ["'self'", "data:"], "media-src": ["'self'", "data:", "blob:"],
  },
}, null, 2) + "\n");
console.log(`website/dist.site is ready: ${filesOf(join(made, "public")).length} files, ${kept.length} of them only in the published website${kept.length ? ":\n" + kept.join("\n") : ""}`);
