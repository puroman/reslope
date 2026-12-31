import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { mountPath, openPage, openReaderMore, readerItem, settleWelcome, signedOutContext, signInAs, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";

const mounts = process.env.RESLOPE_MULTI_CLIENT_URL ? [mountPath(process.env.RESLOPE_MULTI_CLIENT_URL)] : ["", "/migration"];

async function waitForVisit(page: Page, slug: string, versionId: string) {
  await page.waitForFunction((slug: any, versionId: any) => {
    const entries = JSON.parse(localStorage.getItem("sites:recent:v1") ?? "{}").items;
    return entries?.[0]?.slug === slug && entries[0].versionId === versionId;
  }, {}, slug, versionId);
}

for (const mount of mounts) {
  test("Recently viewed preserves the direct or shared entrance at " + (mount || "/"), { timeout: 90_000 }, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount);
    const owner = await browser.newPage();
    owner.setDefaultTimeout(7000);
    await owner.setViewport({ width: 1280, height: 900 });
    await openPage(owner, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
    await Promise.all([owner.waitForNavigation(), owner.click("button[name=account][value=owner]")]);
    await settleWelcome(owner);
    const title = "History review " + randomUUID().slice(0, 8);
    const { slug, versionId, current, token, shareId } = await owner.evaluate(async (base, title) => {
      async function post(path: string, body: any) {
        const response = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        if (!response.ok) throw Error("Fixture setup: " + response.status);
        return response.json();
      }
      const {slug, versionId} = await post("/api/v1/publications", {title, visibility: "private", html: "<h1>Original history entry</h1>"});
      const current = await post("/api/v1/artifacts/" + slug + "/edit?expected_version=" + versionId, {content: "<h1>Revised history entry</h1>"});
      const grant = await post("/api/v1/artifacts/" + slug + "/shares", {policy:"public", versionId});
      return { slug, versionId, current: current.versionId, token: grant.token, shareId: grant.share.id };
    }, publicUrl, title);
    assert.notEqual(current, versionId);
    const visitor = await signedOutContext(browser, publicUrl);
    try {
      await openPage(owner, publicUrl + "/s/" + slug + "?version=" + versionId);
      await waitForVisit(owner, slug, versionId);
      await openPage(owner, publicUrl + "/");
      await owner.locator(".ds-nav-fold[aria-controls=feed-places]").click();
      await owner.locator("#feed-scope-recent").click();
      await owner.waitForSelector("#feed-scope-recent[aria-current=true]");
      const card = '[data-artifact-id="' + slug + '"]';
      const link = card + ' a[aria-label="Open ' + title + '"]';
      await owner.waitForSelector("#feed-results[data-ready] " + link);
      assert.equal(await owner.$eval(link, el => (el as HTMLAnchorElement).href), publicUrl + "/s/" + slug + "?version=" + versionId);
      await owner.locator(link + " [data-preview-state]").click();
      await owner.waitForSelector('[data-artifact-version="' + versionId + '"]');
      await owner.goBack();
      await owner.waitForSelector(card);
      const page = await visitor.newPage();
      page.setDefaultTimeout(7000);
      await page.setViewport({ width: 1280, height: 900 });
      const share = publicUrl + "/v/" + token;
      await openPage(page, share);
      await waitForVisit(page, slug, versionId);
      await openPage(page, publicUrl + "/?scope=recent");
      const direct = share + "?version=" + versionId;
      await page.waitForSelector("#feed-results[data-ready] " + link);
      assert.equal(await page.$eval(link, el => (el as HTMLAnchorElement).href), direct);
      const trigger = card + ' button[aria-label="Actions for ' + title + '"]';
      await page.hover(link);
      await page.locator(trigger).click();
      const expanded = await page.waitForSelector(trigger + "[aria-expanded=true]");
      const menuId = await expanded!.evaluate(el => el.getAttribute("aria-controls"));
      const menu = '[role=menu][id=' + JSON.stringify(menuId) + ']';
      const open = await page.waitForSelector(menu + ' ::-p-aria([name="Open"][role="menuitem"])', { visible: true });
      assert.equal(await open!.evaluate(el => (el as HTMLAnchorElement).href), direct);
      assert.deepEqual(await page.$$eval(menu + " [role=menuitem]", items => items.map(item => item.textContent)), ["Open", "Copy link"],
        "Download here would ask for the current version without the link");
      await page.keyboard.press("Escape");
      await page.waitForSelector(trigger + "[aria-expanded=false]");
      await page.locator(link + " .ds-card-title").click();
      await page.waitForSelector('[data-artifact-version="' + versionId + '"]');
      assert.equal(page.url(), direct);
      await page.goBack();
      await page.waitForSelector(card);
      await page.reload();
      await page.waitForSelector(card);
      const protectedStatus = await owner.evaluate(async (base, slug, id) => {
        const response = await fetch(base + "/api/v1/artifacts/" + slug + "/shares/" + id, { method: "PATCH",
          headers: { "content-type": "application/json" }, body: JSON.stringify({ policy: "passcode", passcode: crypto.randomUUID() }) });
        return response.status;
      }, publicUrl, slug, shareId);
      assert.equal(protectedStatus, 200);
      await page.goto(share);
      await page.waitForSelector("input[name=passcode]");
      await waitForVisit(page, slug, versionId);
      assert.equal(await owner.evaluate(async (base, slug, id) => (await fetch(base + "/api/v1/artifacts/" + slug + "/shares/" + id, {method:"DELETE"})).ok, publicUrl, slug, shareId), true);
      await page.goto(share);
      await page.waitForFunction(() => !JSON.parse(localStorage.getItem("sites:recent:v1") ?? "{}").items?.length);
      await openPage(page, publicUrl + "/?scope=recent");
      await page.waitForSelector(".ds-empty h2");
      assert.equal(await page.$eval(".ds-empty h2", el => el.textContent), "Nothing here yet");
      const clearHistory = async () => {
        await owner.waitForSelector(".ds-scrim", { hidden: true });
        await owner.locator('main button[aria-label="View history"]').click();
        await owner.locator('::-p-aria([name="Clear history"][role="menuitem"])').click();
      };
      const confirm = '[role=alertdialog]';
      await clearHistory();
      await owner.locator(confirm + ' ::-p-aria([name="Cancel"][role="button"])').click();
      await owner.waitForSelector(confirm, { hidden: true });
      await owner.waitForSelector(card);
      await clearHistory();
      await owner.locator(confirm + ' ::-p-aria([name="Clear history"][role="button"])').click();
      await owner.waitForSelector(".ds-empty h2");
    } finally { await visitor.close(); }
    t.diagnostic("Historical fixture " + slug + ", original " + versionId + ", current " + current + ".");
  });

  test("Recently viewed drops what can no longer be opened at " + (mount || "/"), { timeout: 90_000 }, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount);
    const owner = await browser.newPage();
    const visitor = await signedOutContext(browser, publicUrl);
    try {
      owner.setDefaultTimeout(7000);
      await signInAs(owner, publicUrl, "owner");
      const send = (method: any, path: string, body?: any) => owner.evaluate(async (url, method, body) => {
        const response = await fetch(url, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
        if (!response.ok) throw Error(method + " " + url + ": " + response.status);
        return response.json();
      }, publicUrl + path, method, body);
      const publish = (title: string) => send("POST", "/api/v1/publications", { title, visibility: "unlisted", html: `<h1>${title} text</h1>` });
      const deleted = await publish("Deleted later"), closed = await publish("Closed later"), kept = await publish("Kept");
      const history = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("sites:recent:v1") ?? "{}").items ?? []);
      const remembers = (page: Page, sites: any) => page.waitForFunction((wanted: any) => JSON.stringify((JSON.parse(localStorage.getItem("sites:recent:v1") ?? "{}").items ?? [])
        .map((item: any) => item.slug).sort()) === wanted, { polling: 100 }, JSON.stringify(sites.map((site: any) => site.slug).sort()));

      const [page, second] = [await visitor.newPage(), await visitor.newPage()];
      for (const tab of [page, second]) tab.setDefaultTimeout(7000);
      await openPage(page, publicUrl + "/s/" + kept.slug);
      await remembers(page, [kept]);
      await Promise.all([openPage(page, publicUrl + "/s/" + deleted.slug), openPage(second, publicUrl + "/s/" + closed.slug)]);
      await remembers(page, [kept, deleted, closed]);

      await send("DELETE", "/api/v1/artifacts/" + deleted.slug);
      assert.equal((await page.goto(publicUrl + "/s/" + deleted.slug))!.status(), 404);
      await remembers(page, [kept, closed]);
      await send("PUT", "/api/v1/artifacts/" + closed.slug + "/sharing", { visibility: "private" });
      const refused = await page.goto(publicUrl + "/s/" + closed.slug);
      assert.equal(refused!.status(), 403);
      assert.doesNotMatch(await refused!.text(), /Closed later/);
      await remembers(page, [kept]);

      await openPage(owner, publicUrl + "/s/" + kept.slug);
      await remembers(owner, [kept]);
      const [{ visitedAt }] = await history(owner);
      await openReaderMore(owner);
      await owner.locator(readerItem("Rename")).click();
      await owner.waitForSelector(".reader-title-input");
      await owner.$eval(".reader-title-input", input => (input as HTMLInputElement).select());
      await owner.keyboard.type("Renamed while open");
      await owner.keyboard.press("Enter");
      await owner.waitForFunction(() => JSON.parse(localStorage.getItem("sites:recent:v1")!).items[0].title === "Renamed while open");
      assert.equal((await history(owner))[0].visitedAt, visitedAt, "a new title is not another visit");
    } finally { await visitor.close(); }
  });
}
