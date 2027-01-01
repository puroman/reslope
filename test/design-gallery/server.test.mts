/* The pages that the server writes itself, without the web app: compared with saved pictures, and every text can be read. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { createServer } from "vite";
import { each, launch, THEMES } from "../../website/checks/browser.mts";
import { compare } from "./compare.mts";
import { weak } from "../../apps/web/test/weak-text.mts";

const root = join(import.meta.dirname, "../..");

/** The server's own code. It is built by Vite, which gives it the styles as text. */
async function pages(): Promise<Record<string, string>> {
  const vite = await createServer({ root, configFile: false, logLevel: "error", appType: "custom", resolve: { alias: { "@": join(root, "src") } }, server: { middlewareMode: true, ws: false, watch: null }, optimizeDeps: { noDiscovery: true } });
  try {
    const [documents, standalone, packages, page, card, { translatorFor }] = await Promise.all([
      "/src/lib/documents/pages.ts", "/src/lib/standalone-page.ts", "/src/lib/viewing/package-directory.ts", "/src/lib/viewing/page.ts", "/src/lib/site-preview.ts", "@reslope/contracts/i18n",
    ].map(path => vite.ssrLoadModule(path)));
    const name = "Quarterly review.docx", [wrapper] = documents.buildDocumentWrapperFiles({ format: "docx", originalName: name, originalRelpath: `original/${name}` }, 48_200, null, "The preview could not be made.");
    const file = (path: string, size: number) => ({ path, size, mediaType: "text/plain", sha256: "0".repeat(64) });
    return {
      error: standalone.standaloneErrorPage({ title: "Sign-in error", heading: "Unable to sign in", message: "We couldn’t finish signing you in. Please try again.", actions: [{ href: "/a", label: "Retry sign-in", primary: true }, { href: "/", label: "Home" }] }),
      download: new TextDecoder().decode(wrapper.bytes),
      viewer: documents.bundledPdfPage("Quarterly review.pdf"),
      "viewer-app": documents.bundledPdfPage("Quarterly review.pdf", { forApp: true }),
      poster: documents.bundledPdfPage("Quarterly review.pdf", { thumbnail: true }),
      missing: documents.missingPage("plan.html", "/"),
      text: page.textPage("# Plan\n\n1. Measure\n2. Decide\n"),
      directory: packages.directoryPage([file("README.md", 1200), file("data/sales.csv", 48_200), file("charts/year.svg", 9100)], ["charts", "data"], "Quarterly data", standalone.standaloneTokens, translatorFor("en")),
      card: card.renderCardHtml({ kind: "report", headline: "Quarterly review", summary: "Sales grew in every region.", facts: ["sales", "2026"] }),
    };
  } finally { await vite.close(); }
}

test("the pages of the server match their pictures and can be read in light and dark", async t => {
  const all = Object.entries(await pages()), browser = await launch(), pictures = new Map<string, Buffer>(), faint: string[] = [];
  t.after(() => browser.close());
  const font = (await readFile(join(root, "website/public/inter.woff2"))).toString("base64");
  await each(THEMES.flatMap(theme => all.map(([name, html]) => ({ theme, name, html }))), async ({ theme, name, html }) => {
    const page = await browser.newPage({ type: "window" }), id = `${name}-${theme}`;
    // Capture the server markup before any scripts run.
    await page.setJavaScriptEnabled(false);
    await page.setViewport(name === "card" ? { width: 1280, height: 800 } : { width: 800, height: 600 });
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }, { name: "prefers-reduced-motion", value: "reduce" }]);
    await page.setContent(html.replace("＋", "+"));
    // These pages use the fonts of the reader's computer. In a picture they all have the same one, without the signs that it lacks.
    await page.addStyleTag({ content: `@font-face{font-family:Picture;src:url(data:font/woff2;base64,${font})}*{font-family:Picture!important;animation:none!important}.glyph{visibility:hidden;line-height:1}` });
    await page.evaluate(() => document.fonts.load("16px Picture").then(() => document.fonts.ready).then(() => undefined));
    faint.push(...(await weak(page, "body")).map(line => `${id}: ${line}`));
    pictures.set(id, Buffer.from(await page.screenshot()));
    await page.close();
  });
  assert.deepEqual(faint, []);
  // Chrome smooths the rounded directory buttons differently between renders: six pixels varied by 3–5 shades.
  // Moving one button by 1px changes over 600 pixels.
  await compare(pictures, join(import.meta.dirname, "pictures/server"), "test-results/gallery/server", { shades: 3, pixels: 8 });
});
