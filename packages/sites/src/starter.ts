// A small site to begin with, for somebody who has no files yet. It passes the rules and needs no change to be published.
const SCHEMA = "https://reslope.dev/schemas/reslope.site.v1.json";
const style = `:root { color-scheme: light dark; --ink: light-dark(#1d1d1f, #f2f2f3); --soft: light-dark(#6e6e73, #a1a1a6); --paper: light-dark(#fff, #161617); }
* { box-sizing: border-box; }
body { margin: 0; background: var(--paper); color: var(--ink); font: 1.125rem/1.6 system-ui, sans-serif; }
main, header, footer { max-width: 42rem; margin: 0 auto; padding: 1.5rem; }
h1 { font-size: 2.5rem; line-height: 1.15; letter-spacing: -.02em; text-wrap: balance; }
img { max-width: 100%; height: auto; }
a { color: inherit; text-underline-offset: .2em; }
.soft { color: var(--soft); }
`;
const escape = (text: string) => text.replace(/[&<>"]/g, sign => `&#${sign.charCodeAt(0)};`);
const page = (title: string, body: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<link rel="stylesheet" href="/style.css">
</head>
<body>
${body}
</body>
</html>
`;
const template = (body: string) => `<!doctype html>
<html lang="{{ page.lang }}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
{{ seo }}
<link rel="stylesheet" href="/style.css">
</head>
<body>
<header><a href="/">{{ site.name }}</a></header>
<main>
${body}
</main>
</body>
</html>
`;
/** A list of posts with their own pages, a feed and a page for each tag. */
function blog(title: string): Record<string, string> {
  const text = (maxLength: number) => ({ type: "string", maxLength }), list = { template: "templates/list.html", collection: "posts", orderBy: ["publishedAt", "desc"], pagination: { pageSize: 20 } };
  const rules = {
    $schema: SCHEMA, schemaVersion: 1, site: { name: title, language: "en" },
    collections: { posts: {
      public: true, publicFields: ["slug", "title", "description", "body", "image", "publishedAt", "tags", "author", "seo"],
      fields: {
        slug: { type: "slug", required: true }, title: { ...text(120), required: true }, description: text(200), body: { type: "markdown", required: true }, image: { type: "asset" }, tags: { type: "strings" }, author: text(120),
        seo: { type: "object", fields: { title: text(120), description: text(200), noindex: { type: "boolean" }, canonical: { type: "url" } } }, notes: { type: "string", description: "For the people who write. Visitors never get it." },
      },
    } },
    routes: [
      { path: "/", ...list },
      { path: "/posts/:slug", template: "templates/article.html", collection: "posts", lookup: "slug", schemaType: "BlogPosting" },
      { path: "/tags/:tag", ...list, title: "Posts about :tag", filter: { field: "tags", op: "array-contains", value: ":tag" } },
    ],
    seo: { rss: [{ path: "/rss.xml", collection: "posts" }] }, notFound: { template: "templates/404.html" },
  };
  return {
    "reslope.site.json": JSON.stringify(rules, null, 2) + "\n", "public/style.css": style,
    "templates/list.html": template(`<h1>{% if params.tag %}Posts about {{ params.tag }}{% else %}{{ site.name }}{% endif %}</h1>
{% for post in records %}{% render "templates/card.html", post: post %}
{% else %}<p class="soft">There is nothing here yet.</p>
{% endfor %}
{% if pagination.pages > 1 %}<nav>{% if pagination.previous %}<a href="{{ pagination.previous }}" rel="prev">Newer</a>{% endif %} {% if pagination.next %}<a href="{{ pagination.next }}" rel="next">Older</a>{% endif %}</nav>{% endif %}`),
    "templates/card.html": `<article>
<h2><a href="{{ post.url }}">{{ post.title }}</a></h2>
<p class="soft"><time datetime="{{ post.publishedAt }}">{{ post.publishedAt | date: "%-d %B %Y" }}</time></p>
{% if post.description %}<p>{{ post.description }}</p>{% endif %}
</article>
`,
    "templates/article.html": template(`<article>
<h1>{{ record.title }}</h1>
<p class="soft"><time datetime="{{ record.publishedAt }}">{{ record.publishedAt | date: "%-d %B %Y" }}</time>{% if record.author %} by {{ record.author }}{% endif %}</p>
{{ record.image | picture: "(min-width: 42rem) 42rem, 100vw", "eager" }}
{{ record.body | markdown }}
{% for tag in record.tags %}<a href="/tags/{{ tag | url_encode }}">{{ tag }}</a> {% endfor %}
</article>`),
    "templates/404.html": template(`<h1>{% if page.status == 410 %}This page is gone{% else %}Page not found{% endif %}</h1>
<p><a href="/">Go to the first page</a></p>`),
  };
}
export function starter(kind: "page" | "blog", title: string): Record<string, string> {
  if (kind === "blog") return blog(title);
  const name = escape(title);
  const rules = { $schema: SCHEMA, schemaVersion: 1, site: { name: title, language: "en" }, notFound: { file: "templates/404.html" } };
  return {
    "reslope.site.json": JSON.stringify(rules, null, 2) + "\n",
    "public/index.html": page(name, `<main>\n<h1>${name}</h1>\n<p class="soft">This site is new. Replace public/index.html with your first page.</p>\n</main>`),
    "public/style.css": style,
    "templates/404.html": page("Page not found", `<main>\n<h1>Page not found</h1>\n<p><a href="/">Go to the first page</a></p>\n</main>`),
  };
}
