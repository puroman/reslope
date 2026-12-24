import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { mountPath, openPage, signedOutContext, startClientHarness } from "./fixture.mts";

const mounts = process.env.RESLOPE_MULTI_CLIENT_URL ? [mountPath(process.env.RESLOPE_MULTI_CLIENT_URL)] : ["", "/migration"];
for (const mount of mounts) {
  test("Production feed views and official version selection at " + (mount || "/"), { timeout: 90000 }, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount);
    const page = await browser.newPage();
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
    page.setDefaultTimeout(9000);
    await page.setViewport({ width: 1440, height: 960 });
    await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
    await Promise.all([page.waitForNavigation(), page.click("button[name=account][value=owner]")]);
    const title = "Product review " + randomUUID().slice(0, 8);
    const { slug, versionId } = await page.evaluate(async (base, title) => {
      const r = await fetch(base + "/api/v1/publications", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ title, visibility: "private", html: '<h1>Quarterly review</h1><input autofocus><script>document.querySelector("input").focus()</script>' }) });
      if (!r.ok) throw Error("Fixture publication " + r.status);
      const { slug, versionId } = await r.json();
      return { slug, versionId };
    }, publicUrl, title);
    const feed = publicUrl + "/?" + new URLSearchParams({ scope: "owned", q: title });
    const details = await page.evaluate(async (base, title, slug) => {
      const url = new URL(base + "/api/v1/feed");
      url.searchParams.set("q", title);
      const plain = await (await fetch(url)).json();
      url.searchParams.set("controls", "cards");
      const rich = await (await fetch(url)).json();
      return { defaultCards: "cards" in plain, filtered: Object.keys(rich.cards), details: rich.cards[slug] };
    }, publicUrl, title, slug);
    assert.equal(details.defaultCards, false);
    assert.deepEqual(details.filtered, [slug]);
    assert.equal(details.details.versionCount, 1);
    assert.ok(details.details.participants.every((p: any) => !("id" in p) && !("email" in p)));
    await openPage(page, feed);
    const grid = ".lib-grid .lib-card";
    const display = page.locator("button.lib-display");
    await page.waitForSelector(grid);
    const row = '[data-artifact-id="' + slug + '"]';
    assert.equal(await page.$eval(grid + " .ds-card-title", el => el.textContent), title);
    assert.ok(await page.$(grid + ' [aria-label="Access: Private"]'));
    const search = 'input[aria-label="Search site titles"]';
    await page.focus(search);
    const scroll = await page.evaluate(() => scrollY);
    const preview = await page.waitForSelector(row + " iframe[sandbox]");
    assert.equal(await preview!.evaluate(el => (el as HTMLIFrameElement).sandbox.length), 0);
    assert.ok(await preview!.evaluate(el => (el as HTMLElement).inert && (el as HTMLElement).tabIndex === -1));
    assert.equal(new URL(await preview!.evaluate(el => (el as HTMLIFrameElement).src)).pathname, mount + "/api/preview/" + slug);
    await (await preview!.contentFrame())!.waitForSelector("h1");
    await page.waitForSelector(row + ' [data-preview-state="ready"]');
    assert.equal(await page.$eval(search + ":focus", el => (el as HTMLInputElement).value), title);
    assert.equal(await page.evaluate(() => scrollY), scroll);
    await display.click();
    await page.locator('::-p-aria(Feed[role="radio"])').click();
    await page.waitForSelector(".lib-stream .lib-card[data-variant=feed]");
    await page.locator('::-p-aria(Table[role="radio"])').click();
    await page.keyboard.press("Escape");
    await page.waitForSelector('.ds-popover-content[aria-label="Display"]', { hidden: true });
    await page.waitForSelector("tr[data-artifact-id]");
    assert.deepEqual(await page.$$eval(".lib-table thead th", els => els.map(el => el.textContent).filter(Boolean)), ["Site", "Involved", "Access", "Versions", "Updated"]);
    assert.equal(await page.$eval(row + " td:nth-child(3)", el => el.textContent), "Private");
    assert.match(await page.$eval(row + " .lib-faces", el => (el as HTMLElement).title), /Fixture Owner/);
    await page.locator(row + " .lib-versions button").click();
    const option = page.locator(() => [...document.querySelectorAll('[role="menuitem"]')]
      .find(el => el.getClientRects().length > 0 && el.textContent?.trim().startsWith("Version 1"))!);
    await option.click();
    await page.locator('[role="dialog"] ::-p-aria(Cancel[role="button"])').click();
    await page.waitForSelector('[role="dialog"]', { hidden: true });
    assert.match(await page.$eval(row + " .lib-versions", el => el.textContent), /No official version/);
    const trigger = await page.$(row + " .lib-versions button");
    await trigger!.click();
    await option.click();
    await page.locator('[role="dialog"] ::-p-aria(Confirm[role="button"])').click();
    await page.waitForFunction(sel => document.querySelector(sel)?.textContent.includes("Official v1"), {}, row + " .lib-versions");
    await page.waitForSelector(".ds-scrim", { hidden: true });
    assert.ok(await trigger!.evaluate(button => button.isConnected && document.activeElement === button),
      "Confirm returns focus to the same version button");
    const manage = (method: any, versionId?: string) => page.evaluate(async (url, method, versionId) => {
      const { officialRevision } = await (await fetch(url)).json();
      return (await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify({ versionId, expectedRevision: officialRevision }) })).status;
    }, publicUrl + "/api/v1/artifacts/" + slug + "/official", method, versionId);
    const remove = async () => {
      await trigger!.click();
      await page.locator('[role=menu][data-open] ::-p-aria([name="Remove official designation"][role="menuitem"])').click();
      await page.waitForSelector("[role=dialog][data-open]");
    };
    await remove();
    assert.equal(await manage("DELETE"), 200);
    assert.equal(await manage("PUT", versionId), 200);
    await page.locator('[role="dialog"] ::-p-aria(Confirm[role="button"])').click();
    await page.waitForFunction(sel => document.querySelector(sel)?.textContent.includes("Choose again"), {}, row + " [role=alert]");
    assert.match(await page.$eval(row + " .lib-versions", el => el.textContent), /Official v1/, "someone else's change is kept");
    await page.waitForSelector(".ds-scrim", { hidden: true });
    await remove();
    await page.locator('[role="dialog"] ::-p-aria(Confirm[role="button"])').click();
    await page.waitForFunction(sel => document.querySelector(sel)?.textContent.includes("No official version"), {}, row + " .lib-versions");
    await page.waitForSelector(".ds-scrim", { hidden: true });
    await page.locator(row + " .lib-site-title a").click();
    await page.waitForSelector("main [data-artifact-version]");
    assert.equal(await page.$eval("[data-artifact-version]", el => (el as HTMLElement).dataset.artifactVersion), versionId);
    await page.goBack();
    await page.waitForSelector("tr[data-artifact-id]");
    assert.equal(page.url(), feed);
    // Another editor designates a version and adds a revision. Pinning refreshes the row in place.
    const before = await page.waitForSelector(row + " .lib-versions button");
    await before!.click();
    await page.waitForSelector("[role=menu][data-open] [role=menuitem]");
    await page.keyboard.press("Escape");
    assert.equal(await manage("PUT", versionId), 200);
    const edited = await page.evaluate(async url => (await fetch(url, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: "<h1>Next review</h1>" }),
    })).ok, publicUrl + "/api/v1/artifacts/" + slug + "/edit?expected_version=" + versionId);
    assert.ok(edited);
    await page.hover(row);
    await page.locator(row + ' button[aria-label="Pin artifact"]').click();
    await page.waitForFunction(sel => document.querySelector(sel)?.textContent.includes("2 versions total"), {}, row + " .lib-versions");
    assert.ok(await before!.evaluate(button => button.isConnected && button.textContent.includes("Official v1")));
    await page.reload();
    await page.waitForSelector("tr[data-artifact-id]");
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await page.waitForSelector(grid, { visible: true });
    assert.equal(await page.$("tr[data-artifact-id]"), null);
    await page.setViewport({ width: 1440, height: 960 });
    await page.waitForSelector("tr[data-artifact-id]", { visible: true });
    await openPage(page, feed + "&view=feed");
    await page.waitForSelector(".lib-stream .lib-card[data-variant=feed]");
    const anonymous = await signedOutContext(browser, publicUrl);
    const visitor = await anonymous.newPage();
    await openPage(visitor, publicUrl + "/");
    assert.equal(await visitor.evaluate(async url => (await fetch(url)).status, publicUrl + "/api/v1/feed?controls=cards"), 401);
    await anonymous.close();
    t.diagnostic("Private artifact " + slug + ", official revision " + versionId + ".");
  });
}
