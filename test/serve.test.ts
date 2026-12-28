import { symlink } from "node:fs/promises";
import { unzipSync } from "fflate";
import { defaultTreeAdapter, parse, type DefaultTreeAdapterTypes } from "parse5";
import { describe, expect, it } from "vitest";
import { PREVIEW_SANDBOX_CSP, servePreviewFile } from "@/lib/preview";
import { createSite, deleteSite, exportSiteZip, getSiteView } from "@/lib/sites";
import { getStorage, safeRelativePath } from "@/lib/storage";
import { viewingPolicy } from "@/lib/viewing/page";
import { folderFiles, versionFilePath } from "./helpers";

async function publish(index: string, assets: Record<string, string> = {}) {
  const files = folderFiles({ "index.html": index, ...assets });
  const { site, version } = await createSite({ mode: "folder", files });
  const read = (path?: string[]) => servePreviewFile(site.slug, path);
  return { site, version, read };
}

function expectResponse(result: Awaited<ReturnType<typeof servePreviewFile>>, status: number) {
  expect(result.status).toBe(status);
  expect(result.headers).toMatchObject({
    "access-control-allow-origin": "*",
    "content-security-policy": PREVIEW_SANDBOX_CSP,
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  });
  return result.body.toString();
}

describe("Files an embedded page can read", () => {
  it("adds a base and runtime to the page and returns the stylesheet as published", async () => {
    const { site, read } = await publish("<html><head><title>t</title></head><body>hello</body></html>", {
      "app.css": "body{color:red}",
    });
    const page = await read();
    const html = expectResponse(page, 200);
    expect(page.headers["content-type"]).toContain("text/html");
    expect(html).toContain(`<base href="/api/preview/${site.slug}/">`);
    expect(html).toContain("data-artifact-bootstrap");

    const sheet = await read(["app.css"]);
    const css = expectResponse(sheet, 200);
    expect(sheet.headers["content-type"]).toContain("text/css");
    expect(css).not.toContain("data-artifact-bootstrap");
    expect(css).toBe("body{color:red}");
  });

  it("the page, its module and its data all allow reads from the opaque origin", async () => {
    const { read } = await publish("<html><head><title>t</title></head><body><script type=module src=./app.js></script></body></html>", {
      "app.js": "export const x = 1",
      "data.json": '{"a":1}',
    });
    expectResponse(await read(), 200);
    const module = await read(["app.js"]);
    expect(expectResponse(module, 200)).toBe("export const x = 1");
    expect(module.headers["content-type"]).toContain("text/javascript");
    const data = await read(["data.json"]);
    expect(expectResponse(data, 200)).toBe('{"a":1}');
    expect(data.headers["content-type"]).toContain("application/json");
  });

  it("finds a sibling page and a script one directory down", async () => {
    const { read } = await publish("<html><head><title>Home</title></head><body><a href='about.html'>about</a></body></html>", {
      "about.html": "<html><head></head><body>about page</body></html>",
      "assets/app.js": "console.log('nested')",
    });
    expect(expectResponse(await read(["about.html"]), 200)).toContain("about page");
    expect(expectResponse(await read(["assets", "app.js"]), 200)).toContain("nested");
  });

  it("adds only the supplied connection sources to the sandbox", () => {
    expect(viewingPolicy()).toBe(PREVIEW_SANDBOX_CSP);
    expect(viewingPolicy(["", "  "])).toBe(PREVIEW_SANDBOX_CSP);
    expect(viewingPolicy(["https://a.example", "wss://b.example"]))
      .toBe(PREVIEW_SANDBOX_CSP + "; connect-src https://a.example wss://b.example");
  });
});

function elements(parent: DefaultTreeAdapterTypes.ParentNode) {
  return parent.childNodes.filter(defaultTreeAdapter.isElementNode);
}

function sections(html: string) {
  const doc = parse(html);
  expect(doc.mode).toBe("no-quirks");
  const [head, body] = elements(elements(doc)[0]);
  return { head, body };
}

describe("Entry markup and the original download", () => {
  const charset = { tagName: "meta", attrs: [{ name: "charset", value: "utf-8" }] };
  const viewport = (name: string, value: string) => ({
    tagName: "meta", attrs: [{ name: "name", value: name }, { name: "content", value }],
  });
  const text = (tagName: string, value: string) => ({ tagName, childNodes: [{ value }] });
  const script = (value: string) => ({ tagName: "script", attrs: [{ name: "id", value }] });

  it("frames a fragment in standards mode without changing one byte on disk or in the zip", async () => {
    const source = [
      "\uFEFF\r\n<!-- <!doctype html><html> -->\r\n",
      "<title>Résumé</title><style>body { margin: 24px }</style>",
      '<script id="first">const sample = "<html><head>";</script>',
      '<main>Report</main><script id="second">void sample;</script>',
    ].join("");
    const { site, version, read } = await publish(source);
    const html = expectResponse(await read(), 200);
    const { head, body } = sections(html);
    const tags = elements(head);
    expect(tags.slice(0, 4)).toMatchObject([
      charset,
      viewport("viewport", "width=device-width, initial-scale=1"),
      text("style", ":where(body){margin:0}"),
      { tagName: "base", attrs: [{ name: "href", value: `/api/preview/${site.slug}/` }] },
    ]);
    expect(tags.slice(-3)).toMatchObject([text("title", "Résumé"), text("style", "body { margin: 24px }"), script("first")]);
    expect(elements(body)).toMatchObject([text("main", "Report"), script("second")]);
    const encoding = html.indexOf('<meta charset="utf-8">');
    expect(encoding).toBeGreaterThanOrEqual(0);
    expect(encoding).toBeLessThan(1024);
    const start = html.indexOf("data-artifact-bootstrap");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(start).toBeLessThan(html.indexOf("<title>"));
    expect(html).toContain(source.slice(1));

    const original = Buffer.from(source);
    const stored = await getStorage().read(site.id, version.id, "index.html");
    expect(Buffer.from(stored)).toEqual(original);
    const download = await exportSiteZip(site.slug);
    expect(download?.versionId).toBe(version.id);
    expect(Buffer.from(unzipSync(download!.bytes)["index.html"])).toEqual(original);
  });

  it("uses the writer's head, viewport and body when the root is implicit", async () => {
    const { read } = await publish('<!-- lead --><HEAD data-marker="a>b"><meta name="VIEWPORT" content="width=640">' +
      '<title>Explicit head</title></HEAD><BODY class="report"><p>Report</p></BODY>');
    const { head, body } = sections(expectResponse(await read(["index.html"]), 200));
    expect(head.attrs).toEqual([{ name: "data-marker", value: "a>b" }]);
    expect(body.attrs).toEqual([{ name: "class", value: "report" }]);
    expect(elements(head).filter(tag => tag.tagName === "meta")).toMatchObject([charset, viewport("VIEWPORT", "width=640")]);
  });

  it.each([
    ["both", '<!-- lead --><!DoCtYpE html><HTML lang="en"><HEAD>', "<title>Full</title></HEAD><body>Report</body></HTML>"],
    ["doctype", "<!doctype html><head>", "<title>Doctype only</title></head><body>Report</body>"],
    ["root", '<HTML lang="en"><head>', "<title>Root only</title></head><body>Report</body></HTML>"],
  ])("inserts the base inside the existing head for a page with %s", async (_, prefix, suffix) => {
    const { read } = await publish(prefix + suffix);
    const html = expectResponse(await read(), 200);
    expect(html.startsWith(prefix + "<base href=")).toBe(true);
    expect(html.endsWith(suffix)).toBe(true);
    expect(html).not.toContain('<meta charset="utf-8">');
  });

  it.each([
    ["root", '<!doctype html><html lang="en" data-theme="light">', '<meta charset="utf-8"><title>No head</title><p>Report</p>'],
    ["comment", "\uFEFF<!-- lead -->\n<!DOCTYPE html>\n<!-- Another -->\n", "<title>No head</title><body><p>Report</p></body>"],
    ["body", "<!doctype html>", '<body class="report"><p>Report</p></body>'],
  ])("keeps standards mode and the root of a page without a head tag: %s", async (_, prefix, suffix) => {
    const { read } = await publish(prefix + suffix);
    const html = expectResponse(await read(), 200), { head } = sections(html.replace(/^\uFEFF/, "")); // a browser drops the mark
    expect(html.startsWith(prefix + "<base href=")).toBe(true);
    expect(html.endsWith(suffix)).toBe(true);
    expect(elements(head)[0]).toMatchObject({ tagName: "base" });
  });

  it("wraps the fallback entry and leaves secondary HTML unwrapped", async () => {
    const { read } = await publish("Text entry", { "other.html": "<p>Other page</p>" });
    expect(expectResponse(await read(["client", "route"]), 200)).toMatch(/^<!doctype html><html><head>/);
    expect(expectResponse(await read(["other.html"]), 200)).toMatch(/^<base href=/);
  });
});

describe("Which addresses resolve to a page", () => {
  const app = "<html><head></head><body>spa root</body></html>";
  const title = "<html><head><title>t</title></head><body>x</body></html>";

  it("hands extensionless client routes to the application", async () => {
    const { read } = await publish(app);
    expect(expectResponse(await read(["some", "client", "route"]), 200)).toContain("spa root");
  });

  it.each([
    { source: app, path: ["missing.js"] },
    { source: app, path: ["deep", "nested", "missing.png"] },
    { source: title, path: ["nope.json"] },
  ])("reports a missing asset at $path", async ({ source, path }) => {
    const { read } = await publish(source);
    expectResponse(await read(path), 404);
  });

  it("still reports missing assets after the same site answered a client route", async () => {
    const { read } = await publish(app);
    expect(expectResponse(await read(["some", "client", "route"]), 200)).toContain("spa root");
    expectResponse(await read(["missing.js"]), 404);
    expectResponse(await read(["deep", "nested", "missing.png"]), 404);
  });

  it("lets caches keep an asset but never the page or an error", async () => {
    const { read } = await publish(app, { "app.css": "body{}" });
    const caching = async (path?: string[]) => (await read(path)).headers["cache-control"];
    expect(await caching()).toBe("no-store");
    expect(await caching(["client", "route"])).toBe("no-store");
    expect(await caching(["missing.js"])).toBe("no-store");
    expect(await caching(["..", "app.css"])).toBe("no-store");
    expect(await caching(["app.css"])).toBe("public, max-age=60");
  });

  it("reports an invalid path to the requesting page", async () => {
    const { read } = await publish(title);
    expectResponse(await read(["..", "etc", "passwd"]), 400);
  });

  it("returns a readable 404 for an unknown publication", async () => {
    expectResponse(await servePreviewFile("no-such-slug", undefined), 404);
  });

  it("stops serving an existing publication once deleted", async () => {
    const { site, read } = await publish("<h1>x</h1>");
    expect(await getSiteView(site.slug)).not.toBeNull();
    expectResponse(await read(), 200);
    expect(await deleteSite(site.slug)).toBe(true);
    expectResponse(await read(), 404);
  });
});

describe("Website path rules", () => {
  const index = "<h1>guarded</h1>";
  const denied = [
    ["..", "..", "etc", "passwd"], ["..", "etc"], ["a", "..", "..", "b"],
    ["", "etc", "passwd"], ["foo", "", "bar"],
    [".git"], [".git", "config"], ["node_modules"], ["NODE_MODULES", "x"],
    [".env"], [".hidden", "secret.txt"], ["assets", ".secret"],
    ["..\\..\\etc\\passwd"], ["a/../../b"], ["./../x"],
    ["\u0000evil"], ["a\u001fb"], ["\u007f"],
    ["..%2f..%2fpasswd.txt"],
  ];
  it.each(denied.map(path => ({ path })))("refuses the segments $path", async ({ path }) => {
    const { read } = await publish(index);
    expectResponse(await read(path), 400);
  });

  it.each([
    { path: ["%2e%2e", "escape"] },
    { path: ["%2e%2e%2f%2e%2e", "etc"] },
  ])("uses the entry for the literal client path $path", async ({ path }) => {
    const { read } = await publish(index);
    expect(expectResponse(await read(path), 200)).toContain("guarded");
  });

  it("reports a missing file for encoded separators in a plain filename", async () => {
    const { read } = await publish(index);
    expectResponse(await read(["x%2f..%2fpasswd.txt"]), 404);
  });

  it("judges each address afresh after refusals and client paths on the same site", async () => {
    const { read } = await publish(index);
    for (const path of denied) expectResponse(await read(path), 400);
    for (const path of [["%2e%2e", "escape"], ["%2e%2e%2f%2e%2e", "etc"]]) {
      expect(expectResponse(await read(path), 200)).toContain("guarded");
    }
    expectResponse(await read(["x%2f..%2fpasswd.txt"]), 404);
    expectResponse(await read(["..%2f..%2fpasswd.txt"]), 400);
  });

  it("rejects a parent component before opening storage", () => {
    expect(() => safeRelativePath("a/../b")).toThrow(/unsafe/);
  });

  it("refuses a symbolic link added after publication", async () => {
    const { site, version, read } = await publish("<h1>real</h1>");
    await symlink("/etc/hosts", versionFilePath(site.id, version.id, "link.html"));
    expectResponse(await read(["link.html"]), 400);
  });
});
