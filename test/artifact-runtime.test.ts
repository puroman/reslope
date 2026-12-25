import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { PREVIEW_SANDBOX_CSP, servePreviewFile } from "@/lib/preview";
import { createSite } from "@/lib/sites";
import { framePage } from "@/lib/viewing/page";
import { folderFiles } from "./helpers";

type RuntimeWindow = {
  reslope?: { metadata?: object };
  claude?: object;
  firstScript?: {
    aliasKeys: string[];
    sharedUse: boolean;
    lookups: Promise<null>[];
  };
  document: Document;
  close(): void;
};

const { JSDOM } = createRequire(import.meta.url)("jsdom") as {
  JSDOM: new (html: string, options: {
    url: string;
    runScripts: "dangerously";
    pretendToBeVisual: true;
    beforeParse?: (window: RuntimeWindow) => void;
  }) => { window: RuntimeWindow };
};

const base = "/api/preview/runtime/";
const pageScript = `<script>
  window.firstScript = {
    aliasKeys: Object.keys(window.claude ?? {}),
    sharedUse: window.claude?.use === window.reslope.use,
    lookups: [
      window.reslope.use("storage"),
      window.reslope.use("unknown-capability"),
      window.reslope.use("constructor"),
      ...(window.claude?.use ? [window.claude.use("storage")] : []),
    ],
  };
</script>`;

function load(html: string, beforeParse?: (window: RuntimeWindow) => void): RuntimeWindow {
  return new JSDOM(html, {
    url: "https://example.test" + base,
    runScripts: "dangerously",
    pretendToBeVisual: true,
    beforeParse,
  }).window;
}

const framed = (html: string) => framePage(html, { root: base, mount: "", path: "index.html", reader: "*" });
const script = "<script>const map=3</script>";
const passage = "<p>Transfer</p>";
const doc = `<html><head></head><body>${passage}</body></html>`;
const inert = ["template", "iframe", "noscript", "xmp", "noembed", "noframes", "title", "style", "textarea"];

it.each([
  script + "\n<head></head><body>" + passage + "</body>",
  '<!doctype html>\n<!-- first -->\n<script src="route.js"></script>' + doc,
  "<!doctype html>" + doc.replace("<head>", "<head>" + script),
  "<!-- <script>ignored</script> -->" + doc.replace("</body>", script + "</body>"),
  script + "<body>" + passage + "</body>",
  ...inert.map(tag => `<!doctype html><${tag}><head></${tag}>${script}${passage}`),
  '<html x==">' + script + '<head a="">' + passage,
  "<!-->" + script + "<head><!-- -->" + passage,
  "\u00a0<html><head></head>" + script + passage,
  "<html\u00a0a><head></head>" + script + passage,
  "\uFEFF\uFEFF<html><head></head>" + script + passage,
])("places the runtime ahead of authored scripts for %s", source => {
  const window = load(framed(source).replace(/^\uFEFF/, ""));
  try {
    const added = Array.from(window.document.scripts, item => item.hasAttribute("data-artifact-bootstrap"));
    const authored = added.indexOf(false);
    expect(added[0]).toBe(true);
    expect(authored === -1 ? [] : added.slice(authored)).not.toContain(true);
    expect(window.document.querySelector("p")?.textContent).toBe("Transfer");
    expect(window.document.querySelector("base")?.parentElement?.tagName).toBe("HEAD");
  } finally {
    window.close();
  }
});

it("keeps a byte order mark and the doctype ahead of the runtime", () => {
  expect(framed("\uFEFF<!doctype html><html><head></head></html>")).toMatch(/^\uFEFF<!doctype html><html><head><base /);
});

describe("hosted artifact runtime", () => {
  it("is available to the first script in a sandboxed preview and serves assets verbatim", async () => {
    const { site } = await createSite({
      mode: "folder",
      files: folderFiles({
        "index.html": `<!doctype html><!-- <head> --><html><head data-test="a>b">${pageScript}</head></html>`,
        "assets/app.js": "window.appLoaded = true;",
      }),
    });
    const preview = await servePreviewFile(site.slug, undefined);
    expect(preview.status).toBe(200);
    expect(preview.headers["content-security-policy"]).toBe(PREVIEW_SANDBOX_CSP);

    const metadata = { title: "Report" };
    const namespace = { metadata };
    const window = load(String(preview.body), frame => { frame.reslope = namespace; });
    try {
      expect(window.reslope).toBe(namespace);
      expect(window.reslope?.metadata).toBe(metadata);
      expect(window.firstScript?.aliasKeys).toEqual(["use"]);
      expect(window.firstScript?.sharedUse).toBe(true);
      expect(window.firstScript?.lookups.map(value => typeof value.then)).toEqual(Array(4).fill("function"));
      expect(await Promise.all(window.firstScript!.lookups)).toEqual([null, null, null, null]);
    } finally {
      window.close();
    }

    const asset = await servePreviewFile(site.slug, ["assets", "app.js"]);
    expect(Buffer.from(asset.body as Uint8Array).toString()).toBe("window.appLoaded = true;");
  });

  it.each([
    ["a late head", `<!doctype html><html>${pageScript}<head></head><body></body></html>`],
    ["an omitted head", `<!doctype html>${pageScript}<p>Fragment</p>`],
  ])("runs before the first page script with %s", async (_scenario, html) => {
    const { site } = await createSite({ mode: "paste", html });
    const preview = await servePreviewFile(site.slug, undefined);
    const window = load(String(preview.body));
    try {
      expect(window.firstScript?.sharedUse).toBe(true);
      expect(await Promise.all(window.firstScript!.lookups)).toEqual([null, null, null, null]);
    } finally {
      window.close();
    }
  });

  it("preserves the existing Claude namespace while installing use", async () => {
    const claude = { custom: true };
    const window = load(framed(`<html><head>${pageScript}</head></html>`),
      frame => { frame.claude = claude; });
    try {
      expect(window.claude).toBe(claude);
      expect(window.claude).toHaveProperty("custom", true);
      expect(window.firstScript?.sharedUse).toBe(true);
      expect(await Promise.all(window.firstScript!.lookups)).toEqual([null, null, null, null]);
    } finally {
      window.close();
    }
  });
});
