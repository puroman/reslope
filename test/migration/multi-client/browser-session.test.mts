import assert from "node:assert/strict";
import test from "node:test";
import { feedAccounts } from "../../../apps/api/test/feed-fixture.mts";
import { openPage, settleWelcome, startClientHarness } from "./fixture.mts";
import type { HTTPRequest, Page } from "puppeteer-core";
import type { FeedAccount } from "../../../apps/api/test/feed-fixture.mts";

const teamSignIn = 'main a[data-sign-in="team"]';
const signOut = '::-p-aria([name="Sign out"][role="menuitem"])';
const accountMenu = (name: string) => `button[aria-haspopup="menu"][aria-label="${name}"]`;

async function signIn(page: Page, url: any, account: FeedAccount) {
  await openPage(page, url);
  const [idp] = await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.locator(teamSignIn).click()]);
  assert.equal(idp!.status(), 200);
  const actor = 'button[name="account"][value="' + account + '"]';
  await page.waitForSelector(actor);
  await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click(actor)]);
  await settleWelcome(page);
  await page.waitForSelector(accountMenu(feedAccounts[account].displayName), { visible: true });
}

function me(page: Page, path: string) {
  return page.evaluate(async (url: any) => (await (await fetch(url, { cache: "no-store" })).json()).user?.email ?? null, path);
}

for (const mount of ["", "/migration"]) {
  test(`The feed retires its rendered account on a cross-tab session change at ${mount || "/"}`, { timeout: 90_000 }, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount, { seedFeed: true });
    const owner = await browser.newPage();
    owner.setDefaultTimeout(12_000);
    const origin = publicUrl + "/api/v1/auth/me";
    await signIn(owner, publicUrl + "/?scope=owned&q=Owned%2000&view=list", "owner");
    assert.equal(await me(owner, origin), feedAccounts.owner.email);
    const card = '[data-artifact-id="fixture-owned-00"]';
    await owner.waitForSelector(card, { visible: true });
    const logoutTab = await browser.newPage();
    try {
      await openPage(logoutTab, publicUrl + "/account");
      await logoutTab.bringToFront();
      await owner.setRequestInterception(true);
      let hold = true;
      const pending = new Set<HTTPRequest>();
      const checking = Promise.withResolvers<void>();
      const guard = origin + "?controls=feed";
      owner.on("request", request => {
        if (hold && [origin, guard].includes(request.url())) {
          pending.add(request);
          if (request.url() === guard) checking.resolve();
        } else void request.continue();
      });
      try {
        await logoutTab.locator(accountMenu(feedAccounts.owner.displayName)).click();
        const [response] = await Promise.all([
          logoutTab.waitForResponse(r => r.url() === publicUrl + "/api/v1/auth/logout" && r.request().method() === "POST"),
          logoutTab.locator(signOut).click(),
        ]);
        assert.equal(response.status(), 200);
        const wait = setTimeout(() => checking.reject(new Error("The other tab did not verify the changed identity")), 8000);
        try { await checking.promise; } finally { clearTimeout(wait); }
        await owner.waitForFunction(selector => ![...document.querySelectorAll(selector)].some(element => element.checkVisibility()),
          { timeout: 2500, polling: 75 }, card);
      } finally {
        hold = false;
        await Promise.all([...pending].filter(r => !r.isInterceptResolutionHandled()).map(r => r.continue().catch(() => {})));
      }

      await owner.waitForFunction(selector => document.querySelector(selector)?.checkVisibility(),
        { polling: 100 }, teamSignIn);
      assert.equal(await me(owner, origin), null);
      assert.equal(await owner.$(card), null);

      await logoutTab.waitForFunction(url => location.href === url, {}, publicUrl + "/");
      await signIn(logoutTab, publicUrl + "/?scope=owned", "collaborator");
      await owner.waitForFunction(selector => document.querySelector(selector)?.checkVisibility(),
        { polling: 100 }, accountMenu(feedAccounts.collaborator.displayName));
      assert.equal(await owner.$(teamSignIn), null);
      assert.equal(await me(owner, origin), feedAccounts.collaborator.email);
      assert.equal(await owner.$(card), null);
      await owner.bringToFront();
      await owner.reload();
      assert.equal(await me(owner, origin), feedAccounts.collaborator.email);
      assert.equal(await owner.$(card), null);
    } finally {
      await logoutTab.close();
    }
  });

  test(`Automatic browser sign-in follows the IdP and logout preference at ${mount || "/"}`, { timeout: 90_000 }, async t => {
    const { browser, oidc, publicUrl } = await startClientHarness(t, mount, { silentAccount: "owner", automaticSignIn: true });
    const page = await browser.newPage();
    page.setDefaultTimeout(10_000);
    const visited = publicUrl + "/?scope=public&q=retained#result";
    const meUrl = publicUrl + "/api/v1/auth/me";
    const requests: any[] = [];
    page.on("request", request => {
      const url = new URL(request.url());
      if (url.origin === new URL(oidc.issuer).origin && url.pathname === "/authorize") requests.push(url);
    });
    await openPage(page, visited);
    await page.waitForFunction((url, selector) => location.href === url && document.querySelector(selector)?.checkVisibility(),
      {}, visited, accountMenu(feedAccounts.owner.displayName));
    assert.equal(await me(page, meUrl), feedAccounts.owner.email);
    assert.equal(oidc.exchanges, 1);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].searchParams.get("prompt"), "none");
    assert.equal(await page.$(".toast[data-notice=welcome]"), null, "An automatic sign-in is not an explicit login");
    assert.equal(page.url(), visited);

    await page.locator(accountMenu(feedAccounts.owner.displayName)).click();
    const [logout] = await Promise.all([
      page.waitForResponse(r => r.url() === publicUrl + "/api/v1/auth/logout" && r.request().method() === "POST"),
      page.locator(signOut).click(),
    ]);
    assert.equal(logout.status(), 200);
    await page.waitForFunction(url => location.href === url && !document.getElementById("web-state"), {}, publicUrl + "/");
    assert.ok((await page.browserContext().cookies()).some(c => c.name === "reslope_sso_opt_out" && c.httpOnly && c.path === (mount || "/")));
    await page.evaluate(path => sessionStorage.removeItem("reslope:sso-attempt:" + path), mount ? mount + "/" : "/");
    await openPage(page, visited);
    await page.waitForFunction(url => location.href === url && Boolean(document.querySelector('a[aria-label="Sign in or sign up"]')), {}, visited);
    const session = await page.evaluate(async url => (await fetch(url, { cache: "no-store" })).json(), meUrl);
    assert.equal(session.user, null);
    assert.equal(session.autoLogin, false);
    assert.equal(requests.length, 1);
  });

  test(`Automatic browser sign-in returns quietly when the IdP has no session at ${mount || "/"}`, { timeout: 90_000 }, async t => {
    const { browser, oidc, publicUrl } = await startClientHarness(t, mount, { automaticSignIn: true });
    const page = await browser.newPage();
    const visited = publicUrl + "/?scope=public&q=after-prompt#result";
    const authorize = page.waitForRequest(r => {
      const url = new URL(r.url());
      return url.origin === new URL(oidc.issuer).origin && url.pathname === "/authorize" && url.searchParams.get("prompt") === "none";
    });
    const callback = page.waitForResponse(r => new URL(r.url()).pathname === mount + "/api/auth/callback" &&
      new URL(r.url()).searchParams.get("error") === "login_required");
    await openPage(page, visited);
    await authorize;
    assert.equal((await callback).status(), 302);
    await page.waitForFunction(url => location.href === url && Boolean(document.querySelector('a[aria-label="Sign in or sign up"]')), {}, visited);
    await page.waitForNetworkIdle();
    assert.equal(oidc.exchanges, 0);
    assert.equal(await me(page, publicUrl + "/api/v1/auth/me"), null);
    const retry = (await page.browserContext().cookies()).find(c => c.name === "reslope_sso_retry");
    assert.ok(retry?.httpOnly && retry.path === (mount || "/"));
  });
}
