import assert from "node:assert/strict";
import test from "node:test";
import { mountPath, openPage, openReaderMore, startClientHarness } from "./fixture.mts";

const mounts = process.env.RESLOPE_MULTI_CLIENT_URL ? [mountPath(process.env.RESLOPE_MULTI_CLIENT_URL)] : ["", "/migration"];
for (const mount of mounts) {
  test("Preview confirms navigation to the mounted platform at " + (mount || "/"), { timeout: 100_000 }, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount);
    const page = await browser.newPage();
    page.setDefaultTimeout(6500);
    await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
    await Promise.all([page.waitForNavigation(), page.locator("button[name=account][value=owner]").click()]);
    const site = await page.evaluate(async base => {
      const response = await fetch(base + "/api/v1/publications", {
        method: "POST", headers: { "content-type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ title: "Explore link", visibility: "private",
          html: `<!doctype html><html><head><title>Explore link</title></head><body>
            <main style="margin: 220px auto 0; width: max-content">
              <h1>Directory</h1>
              <a id="explore" href="${base}/explore">Open Explore</a>
              <a id="authored" href="${base}/explore" onclick="event.preventDefault(); this.textContent = 'Handled inside preview'">Handle locally</a>
            </main></body></html>` }),
      });
      if (response.status !== 200) throw Error("Fixture publication HTTP " + response.status);
      return response.json();
    }, publicUrl);
    const reader = publicUrl + "/s/" + site.slug;
    const snapshot = reader + "?version=" + site.versionId;
    const presentation = reader + "?presentation=1";
    for (const address of [reader, presentation, snapshot + "&presentation=1"]) {
      await openPage(page, address);
      await page.waitForFunction(() => !document.querySelector("#web-state"));
      const iframe = await page.waitForSelector("iframe.fs-frame");
      assert.equal(await iframe!.evaluate(el => el.contentDocument), null);
      await openReaderMore(page);
      if (address === reader) {
        assert.equal(await page.$eval('.reader-card a.reader-menu-action[target="_blank"]', el => el.href), presentation);
        assert.equal(await page.$eval(".header-immersive", el => (el as HTMLAnchorElement).href), snapshot + "&presentation=1");
        await page.keyboard.press("Escape");
      } else {
        assert.equal(await page.$eval(".presentation-exit", el => (el as HTMLAnchorElement).href), address === presentation ? reader : snapshot);
      }
      const frame = await page.waitForFrame(candidate =>
        candidate.parentFrame() === page.mainFrame() && candidate.url().startsWith(publicUrl + "/api/preview/"));
      const dialog = '[role="alertdialog"]';
      await (await frame.waitForSelector("#authored", { visible: true }))!.click();
      await frame.waitForFunction(() => document.querySelector("#authored")?.textContent === "Handled inside preview");
      assert.equal(page.url(), address);
      assert.equal(await page.$(dialog), null);
      const link = await frame.waitForSelector("#explore", { visible: true });
      await link!.click();
      await page.waitForSelector(dialog, { visible: true });
      assert.equal(await page.$eval(dialog + " h2", el => el.textContent), "Return to Explore?");
      assert.equal(page.url(), address);
      await page.locator(dialog + ' ::-p-aria([name="Cancel"][role="button"])').click();
      await page.waitForSelector(dialog, { hidden: true });
      assert.equal(page.url(), address);
      await link!.click();
      await page.waitForSelector(dialog);
      await Promise.all([page.waitForNavigation(), page.locator(dialog + ' ::-p-aria([name="Continue"][role="button"])').click()]);
      assert.equal(page.url(), publicUrl + "/explore");
      await page.waitForSelector('::-p-aria([name="Explore"][role="heading"])', { visible: true });
      await page.waitForSelector('::-p-aria([name="Fixture Owner"][role="button"])', { visible: true });
    }
  });
}
