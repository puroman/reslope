import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { injectVisualEditor, PREVIEW_SANDBOX_CSP, servePreviewFile } from "@/lib/preview";
import { createSite } from "@/lib/sites";
import { folderFiles } from "./helpers";

type RuntimeWindow = {
  reslope?: { metadata?: object };
  claude?: object;
  firstScript?: {
    aliasKeys: string[];
    sharedUse: boolean;
    lookups: Promise<null>[];
  };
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

  it("preserves the existing Claude namespace while installing use in the visual editor", async () => {
    const claude = { custom: true };
    const window = load(injectVisualEditor(`<html><head>${pageScript}</head></html>`, base, "test-nonce"),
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
