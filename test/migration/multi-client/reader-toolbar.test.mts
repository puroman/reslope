import assert from "node:assert/strict";
import test from "node:test";
import { openReaderMore, readerItem, openPage, settleWelcome, signedOutContext, startClientHarness } from "./fixture.mts";

for (const mount of ["", "/migration"]) {
  test("Reader rename and artifact pins at " + (mount || "/"), { timeout: 90_000 }, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount, { seedFeed: true });
    const page = await browser.newPage();
    page.setDefaultTimeout(6500);
    await page.setViewport({ width: 1440, height: 960 });
    const reader = publicUrl + "/s/fixture-public";
    const signIn = publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/s/fixture-public" });
    await openPage(page, signIn);
    await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click('button[name=account][value=owner]')]);
    await settleWelcome(page);
    await page.waitForSelector("[data-artifact-version]");
    const revision = await page.$eval("[data-artifact-version]", el => (el as HTMLElement).dataset.artifactVersion);
    await openReaderMore(page);
    await page.locator(readerItem("Rename")).click();
    await page.locator(".reader-title-input").fill("Cancelled rename");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".reader-title-input", { hidden: true });
    assert.equal(await page.$eval("main h1", el => el.textContent.trim()), "Public release");
    await openReaderMore(page);
    await page.locator(readerItem("Rename")).click();
    await page.locator(".reader-title-input").fill("Reader launch notes");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector("main h1")?.textContent.trim() === "Reader launch notes");
    await page.waitForSelector(".reader-title-input", { hidden: true });
    await openReaderMore(page);
    await page.locator(readerItem("Pin")).click();
    await page.waitForFunction(async url => (await (await fetch(url)).json()).slugs.includes("fixture-public"), {}, publicUrl + "/api/v1/me/pins");
    await openPage(page, publicUrl + "/?scope=pinned");
    await page.waitForSelector('[data-artifact-id="fixture-public"]');
    await openPage(page, reader);
    await openReaderMore(page);
    assert.equal(await page.$eval("[data-artifact-version]", el => (el as HTMLElement).dataset.artifactVersion), revision);
    await page.setViewport({ width: 390, height: 844 });
    await openReaderMore(page);
    await page.locator(readerItem("Unpin")).click();
    await page.waitForFunction(async url => !(await (await fetch(url)).json()).slugs.includes("fixture-public"), {}, publicUrl + "/api/v1/me/pins");

    const anonymous = await signedOutContext(browser, publicUrl);
    try {
      const visitor = await anonymous.newPage();
      await visitor.setViewport({ width: 1440, height: 960 });
      await openPage(visitor, reader);
      await openReaderMore(visitor);
      assert.equal(await visitor.$(readerItem("Rename")), null);
      assert.equal(await visitor.$eval("main h1", el => el.textContent.trim()), "Reader launch notes");
      await visitor.locator(readerItem("Pin")).click();
      await visitor.reload();
      await openReaderMore(visitor);
      await visitor.waitForSelector(readerItem("Unpin"));
    } finally {
      await anonymous.close();
    }
  });
}
