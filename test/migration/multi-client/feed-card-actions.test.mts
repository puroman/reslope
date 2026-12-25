import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { mountPath, openPage, startClientHarness } from "./fixture.mts";

const mounts = process.env.RESLOPE_MULTI_CLIENT_URL ? [mountPath(process.env.RESLOPE_MULTI_CLIENT_URL)] : ["", "/migration"];

for (const mount of mounts) {
  test("Feed card buttons receive clicks and taps at " + (mount || "/"), { timeout: 60_000 }, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount);
    const page = await browser.newPage();
    page.setDefaultTimeout(8_000);
    await page.setViewport({ width: 1440, height: 960 });
    await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
    await Promise.all([page.waitForNavigation(), page.click("button[name=account][value=owner]")]);

    const title = "Card actions " + randomUUID().slice(0, 8);
    const { slug, versionId } = await page.evaluate(async (url, title) => {
      const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ title, visibility: "private", html: "<h1>Card preview</h1>" }) });
      if (!response.ok) throw new Error("Fixture publication " + response.status);
      return response.json();
    }, publicUrl + "/api/v1/publications", title);
    const feed = publicUrl + "/?" + new URLSearchParams({ scope: "owned", q: title, view: "grid" });
    const card = `#feed-results[data-ready] [data-artifact-id="${slug}"]`;
    const actions = card + " .ds-card-actions";
    const more = actions + ` button[aria-label="Actions for ${title}"]`;
    const moreOpen = more + '[aria-expanded="true"]';
    const choose = (name: string) => page.locator(`[role=menu][data-open] ::-p-aria([name="${name}"][role="menuitem"])`).click();

    await openPage(page, feed);
    await page.waitForSelector(card + ' [data-preview-state="ready"]');
    await page.hover(card + " .ds-card-cover");
    await page.click(more);
    assert.equal(page.url(), feed);
    await page.waitForSelector(moreOpen);
    await page.keyboard.press("Escape");
    await page.waitForSelector(moreOpen, { hidden: true });

    await page.click(more);
    await choose("Share");
    const dialog = '[role="dialog"] h2';
    await page.waitForSelector(dialog, { visible: true });
    assert.equal(await page.$eval(dialog, heading => heading.textContent), `Share “${title}”`);
    await page.keyboard.press("Escape");
    await page.waitForSelector(dialog, { hidden: true });

    await page.waitForSelector(".ds-scrim", { hidden: true });
    await page.click(card + " .ds-card-meta");
    await page.waitForSelector(`[data-artifact-version="${versionId}"]`);
    await page.goBack();
    await page.waitForSelector(card);
    assert.equal(page.url(), feed, "the whole card opens the artifact, not only its picture");

    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await openPage(page, feed);
    await page.tap(more);
    await page.waitForSelector(moreOpen);
    await page.keyboard.press("Escape");
    await page.waitForSelector(moreOpen, { hidden: true });

    await page.tap(card + " .ds-card-cover");
    await page.waitForSelector(`[data-artifact-version="${versionId}"]`);
    assert.equal(new URL(page.url()).pathname, mount + "/s/" + slug);
  });
}
