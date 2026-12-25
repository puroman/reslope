import assert from "node:assert/strict";
import test from "node:test";
import { openPage, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";
import type { FeedAccount } from "../../../apps/api/test/feed-fixture.mts";

async function signIn(page: Page, publicUrl: string, mount: string, account: FeedAccount, route = "/") {
  await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + route }));
  await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.locator(`button[name=account][value=${account}]`).click()]);
}

async function openWorkspaceNavigation(page: Page, mount: string) {
  const toggle = 'button[aria-controls="feed-filters"]';
  await page.waitForFunction(() => !document.getElementById("web-state"));
  await page.locator(toggle + '[aria-expanded="false"]').click();
  await page.waitForSelector(`.app-side-foot a[href="${mount}/for-agents"]`, { visible: true });
}

for (const mount of ["", "/migration"]) {
  test(`Administrator shell and role-specific navigation at ${mount || "/"}`, { timeout: 90_000 }, async t => {
    if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires isolated operator roles");
    const { browser, publicUrl, operatorToken } = await startClientHarness(t, mount, { operatorFixture: true });
    const owner = await browser.newPage();
    await owner.setViewport({ width: 800, height: 800 });
    owner.setDefaultTimeout(12_000);
    const adminLink = `[role=menu] a[href="${mount}/admin"]`;
    const openAccount = async () => {
      await owner.locator(".app-account .account-trigger > button").click();
      await owner.waitForSelector("[role=menu]", { visible: true });
    };
    const route = "/admin/tenants/init";
    const hidden = await owner.goto(publicUrl + route, { waitUntil: "domcontentloaded" });
    assert.equal(hidden!.status(), 404);
    assert.match(hidden!.headers()["cache-control"], /no-store/);
    assert.equal(await owner.$(".ds-settings-layout"), null);
    await signIn(owner, publicUrl, mount, "collaborator");
    await owner.waitForSelector('.app-head button[aria-label="Fixture Collaborator"]', { visible: true });
    await openWorkspaceNavigation(owner, mount);
    await owner.keyboard.press("Escape");
    await owner.waitForSelector('button[aria-controls="feed-filters"][aria-expanded="false"]');
    await openAccount();
    assert.equal(await owner.$(adminLink), null);
    assert.equal((await owner.goto(publicUrl + route, { waitUntil: "domcontentloaded" }))!.status(), 404);

    const authenticatedShell = await fetch(publicUrl + route, { headers: { authorization: "Bearer " + operatorToken } });
    assert.equal(authenticatedShell.status, 200);
    assert.match(authenticatedShell.headers.get("cache-control")!, /private, no-store/);
    assert.match(authenticatedShell.headers.get("vary")!, /Authorization/i);
    const html = await authenticatedShell.text();
    assert.match(html, /class="header-section [^"]*">Administration<\/span>/);
    const backLink = html.match(/<a\b[^>]*\btitle="Back to sites"[^>]*>/)?.[0];
    assert.ok(backLink?.includes(`href="${mount}/"`));
    assert.ok(!html.includes(operatorToken!));

    await signIn(owner, publicUrl, mount, "owner", route);
    await owner.waitForSelector(".page-admin .tenant-settings-sections");
    assert.equal(await owner.$eval(".site-header .header-section", el => el.textContent), "Administration");
    assert.equal(await owner.$(".site-header .shell-quiet-nav"), null);
    assert.equal(await owner.$$eval("main#main", elements => elements.length), 1);
    assert.equal(await owner.$eval('.ds-settings-side [aria-current="page"]', el => new URL((el as HTMLAnchorElement).href).pathname), mount + "/admin/tenants");
    await owner.waitForSelector(".site-header .notification-bell");
    const back = 'nav[aria-label="Settings"] a[title="Back to sites"]';
    assert.equal(await owner.$eval(back, el => el.textContent), "Back to sites");
    assert.equal(await owner.$eval(back, el => new URL(el.href).pathname), mount + "/");
    for (let tabs = 0; tabs < 12 && !await owner.$(back + ":focus"); tabs++) {
      await owner.keyboard.press("Tab");
    }
    assert.ok(await owner.$(back + ":focus"), "The Settings return link is reachable with Tab");
    await Promise.all([owner.waitForNavigation({ waitUntil: "domcontentloaded" }), owner.keyboard.press("Enter")]);
    await openAccount();
    await owner.waitForSelector(adminLink, { visible: true });
    assert.equal(new URL(owner.url()).pathname, mount + "/");
    assert.equal(await owner.$(".site-header .header-section"), null);
    assert.equal(await owner.$(".page-admin"), null);
    await owner.locator(adminLink).click();
    await owner.waitForSelector(".page-admin .ds-stats", { visible: true });
    assert.equal(new URL(owner.url()).pathname, mount + "/admin");
  });
}
