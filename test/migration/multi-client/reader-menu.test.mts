import assert from "node:assert/strict";
import test from "node:test";
import { openReaderMore, readerItem, readerMenu, revealReader, openPage, signedOutContext, startClientHarness } from "./fixture.mts";

for (const mount of ["", "/migration"]) {
  test("Reader menu and deletion at " + (mount || "/"), { timeout: 90_000 }, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount);
    const page = await browser.newPage();
    page.setDefaultTimeout(6500);
    await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
    await Promise.all([page.waitForNavigation(), page.click('button[name=account][value=owner]')]);
    const { slug } = await page.evaluate(async url => {
      const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Reader menu", html: "<h1>Reader content</h1>", visibility: "public" }) });
      if (!response.ok) throw new Error("Could not create fixture publication");
      return response.json();
    }, publicUrl + "/api/v1/publications");
    const original = publicUrl + "/s/" + slug;
    await openPage(page, original);
    await page.waitForSelector("[data-artifact-version]");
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
      assert.deepEqual(await tab.$$eval(`${readerMenu} [role=menuitem]`, items => items.map(item => item.textContent)), ["Versions", "Pin", "Download"]);
    } finally { await visitor.close(); }
    await openReaderMore(page);
    assert.deepEqual(await page.$$eval(`${readerMenu} [role=menuitem]`, items => items.map(item => item.textContent)),
      ["Versions", "Pin", "Create shortcut", "Download", "Save as template", "Rename", "Delete"]);
    await page.locator(readerItem("Delete")).click();
    const deletion = '[role="alertdialog"]';
    await page.locator(deletion + ' ::-p-aria([name="Cancel"][role="button"])').click();
    await page.waitForSelector(deletion, { hidden: true });
    assert.equal(page.url(), original);
    await openReaderMore(page);
    await page.locator(readerItem("Delete")).click();
    await page.locator(deletion + ' ::-p-aria([name="Delete"][role="button"])').click();
    await page.waitForFunction(path => location.pathname.replace(/\/$/, "") === path, {}, mount);
    assert.equal((await page.goto(original))!.status(), 404);
  });
}
