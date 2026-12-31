import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { mountPath, openPage, signedOutContext, startClientHarness } from "./fixture.mts";

const mounts = process.env.RESLOPE_MULTI_CLIENT_URL ? [mountPath(process.env.RESLOPE_MULTI_CLIENT_URL)] : ["", "/migration"];
for (const mount of mounts) {
  test("Production feed views at " + (mount || "/"), { timeout: 90000 }, async t => {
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
    const search = 'input[aria-label="Search artifacts"]';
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
    await page.locator('::-p-aria([name="Table"][role="menuitemradio"])').click();
    await page.waitForSelector(".ds-scrim", { hidden: true });
    await page.waitForFunction(sel => document.querySelector(sel)!.getBoundingClientRect().width < 100, {}, row + " .ds-card-cover");
    assert.equal(await page.$(row + " .lib-word"), null);
    const manage = (method: any, versionId?: string) => page.evaluate(async (url, method, versionId) => {
      const { officialRevision } = await (await fetch(url)).json();
      return (await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify({ versionId, expectedRevision: officialRevision }) })).status;
    }, publicUrl + "/api/v1/artifacts/" + slug + "/official", method, versionId);
    assert.equal(await manage("PUT", versionId), 200);
    await page.reload();
    await page.waitForFunction(sel => document.querySelector(sel)?.textContent === "Official", {}, row + " .lib-word");
    await page.locator(row + " .ds-card-title").click();
    await page.waitForSelector("main [data-artifact-version]");
    assert.equal(await page.$eval("[data-artifact-version]", el => (el as HTMLElement).dataset.artifactVersion), versionId);
    await page.goBack();
    await page.waitForSelector(row);
    assert.equal(page.url(), feed);
    const inList = () => page.waitForFunction(sel => document.querySelector(sel)!.getBoundingClientRect().width < 100, {}, row + " .ds-card-cover");
    await inList();
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await inList();
    await page.setViewport({ width: 1440, height: 960 });
    await openPage(page, feed + "&view=feed");
    await inList();
    assert.equal(await page.$eval(row + " .ds-card-title", el => el.textContent), title, "an old address of the feed view opens the library");
    const anonymous = await signedOutContext(browser, publicUrl);
    const visitor = await anonymous.newPage();
    await openPage(visitor, publicUrl + "/");
    assert.equal(await visitor.evaluate(async url => (await fetch(url)).status, publicUrl + "/api/v1/feed?controls=cards"), 401);
    await anonymous.close();
    t.diagnostic("Private artifact " + slug + ", official version " + versionId + ".");
  });
}
