import assert from "node:assert/strict";
import test from "node:test";
import { openReaderMore, revealReader, openPage, signedOutContext, startClientHarness } from "./fixture.mts";

for (const mount of ["", "/migration"]) {
  test("Reader menu, account and independent copy at " + (mount || "/"), { timeout: 90_000 }, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount);
    const page = await browser.newPage();
    page.setDefaultTimeout(6500);
    await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
    await Promise.all([page.waitForNavigation(), page.click('button[name=account][value=owner]')]);
    const { slug, versionId } = await page.evaluate(async url => {
      const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Independent reader copy", html: "<h1>Reader copy content</h1>", visibility: "public" }) });
      if (!response.ok) throw new Error("Could not create fixture publication");
      const { slug, versionId } = await response.json();
      return { slug, versionId };
    }, publicUrl + "/api/v1/publications");
    const original = publicUrl + "/s/" + slug;
    await openPage(page, original);
    await page.waitForSelector("[data-artifact-version]");
    const clickAction = (name: string) => page.locator(`.reader-card ::-p-aria([name="${name}"])`).click();
    await openReaderMore(page);
    await page.waitForSelector(".reader-card-head .reader-account .account-trigger");
    assert.equal(await page.$(".reader-card [data-viewer-return]"), null);
    assert.ok((await page.$$(".reader-card .reader-menu-group")).length >= 3);
    assert.equal(await page.$$eval(".reader-card .reader-menu-group", groups =>
      [...groups.at(-1)!.querySelectorAll(".reader-menu-action")].at(-1)?.textContent.trim()), "Delete");
    await clickAction("Save as new site");
    await page.waitForFunction(id => (document.querySelector("[data-artifact-version]") as HTMLElement)?.dataset.artifactVersion !== id &&
      document.querySelector("main h1")?.textContent.includes("(copy)"), {}, versionId);
    const copy = page.url();
    assert.notEqual(new URL(copy).pathname, new URL(original).pathname);
    await openReaderMore(page);
    await clickAction("Delete");
    const deletion = '[role="alertdialog"]';
    await page.locator(deletion + ' ::-p-aria([name="Cancel"][role="button"])').click();
    await page.waitForSelector(deletion, { hidden: true });
    assert.equal(page.url(), copy);
    await openReaderMore(page);
    await clickAction("Delete");
    await page.locator(deletion + ' ::-p-aria([name="Delete site"][role="button"])').click();
    await page.waitForFunction(path => location.pathname.replace(/\/$/, "") === path, {}, mount);
    assert.equal((await page.goto(copy))!.status(), 404);
    await openPage(page, original);
    assert.equal(await page.$eval("[data-artifact-version]", el => (el as HTMLElement).dataset.artifactVersion), versionId);
    const visitor = await signedOutContext(browser, publicUrl);
    try {
      const tab = await visitor.newPage();
      await openPage(tab, original);
      await revealReader(tab);
      await tab.locator(".reader-share").click();
      const sharing = '.unified-share[role="dialog"]';
      await tab.waitForSelector(sharing, { visible: true });
      assert.equal(await tab.$(sharing + ' input[type="search"]'), null);
      await tab.keyboard.press("Escape");
      await tab.waitForSelector(sharing, { hidden: true });
      await openReaderMore(tab);
      await tab.locator('.reader-card ::-p-aria([name="Save as new site"])').click();
      const signIn = '[role="dialog"] a[href*="/api/auth/login"]';
      await tab.waitForSelector(signIn, { visible: true });
      const target = await tab.$eval(signIn, a => new URL(a.href).searchParams.get("return_to"));
      assert.equal(target, mount + "/s/" + slug);
      await tab.locator('[role="dialog"] ::-p-aria([name="Keep browsing"][role="button"])').click();
      await tab.waitForSelector(signIn, { hidden: true });
      await openReaderMore(tab);
      assert.equal(await tab.$('.reader-card ::-p-aria([name="Delete"])'), null);
      await tab.locator('::-p-aria([name="Edit (Sign in required)"])').click();
      await tab.waitForSelector(signIn, { visible: true });
      assert.equal(await tab.$eval(signIn, a => new URL(a.href).searchParams.get("return_to")), mount + "/s/" + slug + "/edit");
    } finally { await visitor.close(); }
  });
}
