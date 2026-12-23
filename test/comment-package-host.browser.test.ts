import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "puppeteer-core";
import { commentPreviewBootstrap } from "@/lib/comment-bridge";
import { openScreen } from "./fixtures/screen";

describe.skipIf(!process.env.E2E_CHROME)("Changing publications in the preview host", () => {
  let app: Awaited<ReturnType<typeof openScreen>>, page: Page;

  beforeAll(async () => {
    app = await openScreen("test/fixtures/comment-package-host.tsx", async (request, response) => {
      const path = new URL(request.url!, app.origin).searchParams.get("path")!;
      const script = commentPreviewBootstrap(path, app.origin, false, app.origin + "/", path !== "index.html");
      response.setHeader("content-type", "text/html");
      response.end(`<!doctype html><head>${script}</head><body><h1>Package report</h1></body>`);
    });
    page = await app.browser.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(app.origin);
  }, 30_000);
  afterAll(() => app?.close());

  it("round-trips a selection across package history, a website and back", async () => {
    for (const [button, expected] of [
      ["current", ".git/report.html"], ["history", "node_modules/docs/index.html"],
      ["legacy", "index.html"], ["current", ".git/report.html"],
    ]) {
      await page.click("#" + button);
      const status = `output[data-file="${expected}"]`;
      await page.waitForSelector(status);
      const frame = page.mainFrame().childFrames()[0];
      await page.click("#pick");
      await frame.waitForSelector("html[data-artifact-comment-select]");
      await frame.click("h1");
      await page.waitForSelector("#return:enabled");
      const anchor = await page.$eval(status, output => JSON.parse(output.textContent!));
      expect(anchor).toMatchObject({ kind: "html", filePath: expected, quote: { exact: "Package report" } });
      await page.click("#return");
      await page.waitForSelector(status + '[data-result="exact"]');
    }
  });
});
