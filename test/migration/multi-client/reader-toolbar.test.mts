import assert from "node:assert/strict";
import test from "node:test";
import { openReaderMore, openPage, settleWelcome, signedOutContext, startClientHarness } from "./fixture.mts";

for (const mount of ["", "/migration"]) {
  test("Reader metadata and artifact pins at " + (mount || "/"), { timeout: 90_000 }, async t => {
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
    const title = ".reader-card button.as-title";
    assert.ok(await page.$(title), "The owner can rename the artifact from More");
    await page.locator(title).click();
    await page.locator('input[aria-label="Site title"]').fill("Cancelled rename");
    await page.keyboard.press("Escape");
    assert.equal(await page.$eval("main h1", el => el.textContent.trim()), "Public release");
    await page.locator(title).click();
    await page.locator('input[aria-label="Site title"]').fill("Reader launch notes");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector("main h1")?.textContent.trim() === "Reader launch notes");
    await page.locator(".reader-card .as-description").click();
    await page.locator('input[aria-label="Description"]').fill("Reader metadata on the migration build");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector(".viewer-description")?.textContent.includes("Reader metadata"));
    await page.locator(".reader-card .tag-trigger").click();
    await page.locator('.tag-panel:popover-open input[aria-label="Add a tag"]').fill("parity-check");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector(".tag-panel:popover-open")?.textContent.includes("parity-check"));
    await page.keyboard.press("Escape");
    await openReaderMore(page);
    await page.locator('.reader-pin[aria-label="Pin artifact"]').click();
    await page.waitForFunction(async url => (await (await fetch(url)).json()).slugs.includes("fixture-public"), {}, publicUrl + "/api/v1/me/pins");
    await openPage(page, publicUrl + "/?scope=pinned");
    await page.waitForSelector('[data-artifact-id="fixture-public"]');
    await openPage(page, reader);
    await openReaderMore(page);
    assert.equal(await page.$eval("[data-artifact-version]", el => (el as HTMLElement).dataset.artifactVersion), revision);
    assert.equal(await page.$eval(".viewer-description", el => el.textContent), "Reader metadata on the migration build");
    assert.equal(await page.$eval(".reader-pin", el => el.getAttribute("aria-pressed")), "true");
    await page.setViewport({ width: 390, height: 844 });
    await page.waitForSelector(".reader-card .official-bar", { visible: true });
    await page.locator(".reader-card .as-description").click();
    await page.locator('.reader-card input[aria-label="Description"]').fill("Shortened on a phone");
    const described = page.waitForResponse(response => response.url().endsWith("/description") && response.request().method() === "PUT");
    await page.keyboard.press("Enter");
    assert.equal((await described).status(), 200);
    await page.waitForFunction(() => document.querySelector(".viewer-description")?.textContent === "Shortened on a phone");
    await openReaderMore(page);
    const phoneTags = ".reader-card .tag-trigger";
    assert.equal(await page.$eval(phoneTags, el => el.textContent), "Tags 2");
    assert.ok(await page.$eval(phoneTags, el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    }), "Phone tags are reachable within the reader menu");
    await page.locator(phoneTags).click();
    await page.locator('.tag-panel:popover-open button[aria-label="Remove tag parity-check"]').click();
    await page.waitForFunction(() => document.querySelector(".tag-panel:popover-open") &&
      !document.querySelector('.tag-panel:popover-open button[aria-label="Remove tag parity-check"]'));
    await page.keyboard.press("Escape");
    await openReaderMore(page);
    await page.locator('.reader-pin[aria-label="Unpin artifact"]').click();
    await page.waitForFunction(async url => !(await (await fetch(url)).json()).slugs.includes("fixture-public"), {}, publicUrl + "/api/v1/me/pins");

    const anonymous = await signedOutContext(browser, publicUrl);
    try {
      const visitor = await anonymous.newPage();
      await visitor.setViewport({ width: 1440, height: 960 });
      await openPage(visitor, reader);
      await openReaderMore(visitor);
      assert.equal(await visitor.$(title), null);
      assert.equal(await visitor.$(".as-description"), null);
      assert.equal(await visitor.$eval(".viewer-description", el => el.textContent), "Shortened on a phone");
      assert.equal(await visitor.$eval("main h1", el => el.textContent.trim()), "Reader launch notes");
      await visitor.locator(".reader-card .tag-trigger").click();
      assert.equal(await visitor.$(".tag-panel:popover-open input"), null);
      assert.equal(await visitor.$eval(".tag-panel:popover-open a", a => a.href), publicUrl + "/?tag=review");
      await visitor.keyboard.press("Escape");
      await openReaderMore(visitor);
      await visitor.locator(".reader-pin").click();
      await visitor.reload();
      await openReaderMore(visitor);
      await visitor.waitForSelector('.reader-pin[aria-pressed="true"]');
    } finally {
      await anonymous.close();
    }
  });
}
