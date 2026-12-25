import assert from "node:assert/strict";
import test from "node:test";
import { openPage, openReaderMore, readerMenu, signedOutContext, signInAs, startClientHarness } from "./fixture.mts";
import type { Frame, Page } from "puppeteer-core";

const files = [
  { path: "reports/index.html", content: '<!doctype html><link rel="stylesheet" href="/assets/page.css"><script defer src="slow.js"></script><h1>Report</h1><a href="next.htm">Next</a>' },
  { path: "reports/next.htm", content: "<h1>Next page</h1>" },
  { path: "reports/slow.js", content: "document.title = 'done';" },
  { path: "assets/page.css", content: "h1 { color: rgb(12, 34, 56) }" },
];

for (const mount of ["", "/migration"]) {
  test(`The file list of a package stays within reach at ${mount || "/"}`, { timeout: 90_000 }, async t => {
    if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires an isolated package");
    const { browser, publicUrl } = await startClientHarness(t, mount);
    const owner = await browser.newPage();
    await signInAs(owner, publicUrl, "owner");
    const { slug, token } = await owner.evaluate(async (base, files) => {
      const post = async (path: string, body: any) => {
        const response = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        if (!response.ok) throw Error(path + ": " + response.status);
        return response.json();
      };
      let site = await post("/api/v1/publications", { title: "Nested package", visibility: "private", files });
      const { versionId } = site;
      while (!site.slug) {
        await new Promise(resolve => setTimeout(resolve, 200));
        const job = await (await fetch(base + "/api/v1/uploads/" + versionId)).json();
        if (job.status === "failed" || job.error) throw Error("The package was not processed");
        site = job.result ?? site;
      }
      const { token } = await post("/api/v1/artifacts/" + site.slug + "/shares", { policy: "public", mode: "view", versionId });
      return { slug: site.slug, token };
    }, publicUrl, files);
    const visitor = await signedOutContext(browser, publicUrl);
    try {
      for (const [page, address] of [[owner, "/s/" + slug], [await visitor.newPage(), "/v/" + token]] as [Page, string][]) {
        await page.bringToFront();
        page.setDefaultTimeout(10_000);
        await openPage(page, publicUrl + address);
        const back = `${readerMenu} :has(> [data-package-directory])`, report = 'a[href="reports/index.html"]';
        const frame = await (await page.waitForSelector("iframe.fs-frame"))!.contentFrame() as Frame;
        const folders = (open: any) => frame.waitForFunction((open: any) => {
          const all = [...document.querySelectorAll("details")];
          return all.length && all.every(folder => folder.open === open);
        }, {}, open);
        await frame.waitForSelector(report);
        await folders(false);
        await frame.focus('[data-expand="true"]');
        await page.keyboard.press("Enter");
        await folders(true);
        await page.setViewport({ width: 390, height: 844 });
        assert.ok(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.setViewport({ width: 1280, height: 900 });

        const slow = (request: any) => new URL(request.url()).pathname.endsWith("/slow.js");
        const hold = (request: any) => { if (!slow(request)) void request.continue(); };
        await page.setRequestInterception(true);
        page.on("request", hold);
        const [held] = await Promise.all([page.waitForRequest(slow), frame.click(report)]);
        await frame.waitForFunction(() => document.querySelector("h1")?.textContent === "Report" && getComputedStyle(document.querySelector("h1")!).color === "rgb(12, 34, 56)");
        assert.notEqual(await frame.evaluate(() => document.readyState), "complete");
        await openReaderMore(page);
        await page.waitForSelector(back);
        await page.locator(back).click();
        await frame.waitForSelector(report);
        page.off("request", hold);
        await held.abort().catch(() => {});
        await page.setRequestInterception(false);

        await openReaderMore(page);
        await page.waitForSelector(back, { hidden: true });
        await page.evaluate(() => new Promise<void>(resolve => {
          function received(event: any) {
            if (event.source !== window || event.data?.type !== "artifact:package-location") return;
            window.removeEventListener("message", received);
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
          }
          window.addEventListener("message", received);
          window.postMessage({ type: "artifact:package-location", directory: false }, "*");
        }));
        assert.equal(await page.$(back), null, "only the preview says where it is");
        await page.keyboard.press("Escape");
        await frame.click('[data-expand="true"]');
        await frame.locator(report).click();
        await frame.locator('::-p-aria([name="Next"][role="link"])').click();
        await frame.waitForFunction(() => document.querySelector("h1")?.textContent === "Next page");
        await openReaderMore(page);
        await page.locator(back).click();
        await frame.waitForSelector(report);
      }
    } finally { await visitor.close(); }
  });
}
