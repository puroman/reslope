// A small site to begin with, for somebody who has no files yet. It passes the rules and needs no change to be published.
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
export function starter(kind: "page" | "blog", title: string): Record<string, string> {
  const name = escape(title);
  const rules = { $schema: "https://reslope.dev/schemas/reslope.site.v1.json", schemaVersion: 1, site: { name: title, language: "en" }, notFound: { file: "templates/404.html" } };
  return {
    "reslope.site.json": JSON.stringify(rules, null, 2) + "\n",
    "public/index.html": page(name, `<main>\n<h1>${name}</h1>\n<p class="soft">This site is new. Replace public/index.html with your first page.</p>\n</main>`),
    "public/style.css": style,
    "templates/404.html": page("Page not found", `<main>\n<h1>Page not found</h1>\n<p><a href="/">Go to the first page</a></p>\n</main>`),
  };
}
