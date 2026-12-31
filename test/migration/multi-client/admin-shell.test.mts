import assert from "node:assert/strict";
import test from "node:test";
import { feedAccounts } from "../../../apps/api/test/feed-fixture.mts";
import { openAccountMenu, openPage, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";
import type { FeedAccount } from "../../../apps/api/test/feed-fixture.mts";

async function signIn(page: Page, publicUrl: string, mount: string, account: FeedAccount) {
  await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
  await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.locator(`button[name=account][value=${account}]`).click()]);
}

for (const mount of ["", "/migration"]) {
  test(`The old administration pages lead to the command line at ${mount || "/"}`, { timeout: 90_000 }, async t => {
    if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires isolated operator roles");
    const { browser, publicUrl, operatorToken } = await startClientHarness(t, mount, { operatorFixture: true });
    const page = await browser.newPage();
    await page.setViewport({ width: 800, height: 800 });
    page.setDefaultTimeout(12_000);
    /** The page is the same for everybody, so it tells nobody who is an administrator. */
    async function checkPages() {
      for (const [route, powers] of [["/admin"], ["/admin/users"], ["/admin/tenants/init"], ["/tenants", "workspaces"], ["/authorization", "workspaces,artifacts"]]) {
        const response = await openPage(page, publicUrl + route);
        assert.match(response!.headers()["cache-control"], /private, no-store/, route);
        assert.match(response!.headers()["x-robots-tag"], /noindex/, route);
        await page.waitForFunction(() => !document.getElementById("web-state"));
        assert.equal(await page.$eval("main#main", el => (el as HTMLElement).innerText.replace(/\s+/g, " ")),
          `Administration is in the command line ${powers ? "The administrator of a workspace" : "An administrator"} signs in with this command. reslope login --allow ${powers ?? "admin"} Copy Back to the library Read the guide`, route);
      }
    }
    await checkPages();
    for (const account of ["collaborator", "owner"] as const) {
      await signIn(page, publicUrl, mount, account);
      await openAccountMenu(page, feedAccounts[account].displayName);
      await page.waitForSelector(`[role=menu] a[href="${mount}/account"]`, { visible: true });
      assert.deepEqual(await page.$$eval("[role=menu] [role=menuitem]", items => items.map(item => item.textContent!.trim())),
        ["Settings", "Sign out"], account);
      await checkPages();
    }
    await Promise.all([page.waitForFunction(path => location.pathname.replace(/\/$/, "") === path, {}, mount),
      page.locator('main ::-p-aria([name="Back to the library"][role="link"])').click()]);
    await page.waitForSelector(".app-head", { visible: true });

    const withToken = await fetch(publicUrl + "/admin", { headers: { authorization: "Bearer " + operatorToken } });
    assert.equal(withToken.status, 200);
    assert.ok(!(await withToken.text()).includes(operatorToken!));
  });
}
