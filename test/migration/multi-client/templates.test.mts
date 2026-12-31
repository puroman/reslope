import assert from "node:assert/strict";
import test from "node:test";
import { openPage, openReaderMore, readerItem, settleWelcome, startClientHarness } from "./fixture.mts";

for (const mount of ["", "/migration"]) {
  test("start from a task, open the private artifact and save a personal template at " + (mount || "/"), { timeout: 90_000 }, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount);
    const page = await browser.newPage();
    page.setDefaultTimeout(12_000);
    await page.setViewport(mount ? { width: 390, height: 844, isMobile: true, hasTouch: true } : { width: 1366, height: 850 });
    await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
    await Promise.all([page.waitForNavigation(), page.click('button[name=account][value=owner]')]);
    await settleWelcome(page);
    const button = (name: string) => page.locator(`::-p-aria([name="${name}"][role="button"])`);
    if (mount) {
      await page.locator(".app-toggle [aria-controls=feed-filters]").click();
      await page.locator(".app-side-tools button").click();
    }
    // The search of the library finds templates too.
    await page.locator('input[aria-label="Search artifacts"]').fill("track sales opportunities");
    await page.locator('main ::-p-aria([name="Sales CRM"][role="link"])').click();
    const preview = await page.waitForSelector('iframe[title="Template preview"]');
    assert.equal(await preview!.evaluate(el => el.getAttribute("sandbox")), "");
    await button("Create private copy").click();
    await page.waitForSelector("[data-artifact-version]");
    const path = new URL(page.url()).pathname;
    assert(path.startsWith(mount + "/s/"));
    const slug = path.split("/").pop()!;
    assert.equal(await page.evaluate(async url => (await (await fetch(url)).json()).access, publicUrl + "/api/v1/artifacts/" + slug + "/sharing"), "private");
    await openReaderMore(page);
    await page.locator(readerItem("Save as template")).click();
    await page.locator('[role=dialog] input[name="title"]').fill("Personal opportunity board");
    await page.locator('[role=dialog] input[type=checkbox]').click();
    await button("Save template").click();
    await page.waitForSelector("[role=dialog]", { hidden: true });
    const listings = await page.evaluate(async url => (await (await fetch(url)).json()).templates, publicUrl + "/api/v1/templates?scope=personal");
    assert.equal(listings[0].title, "Personal opportunity board");
    assert.equal(listings[0].canManage, true);
  });
}
