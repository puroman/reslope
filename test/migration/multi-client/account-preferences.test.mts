import assert from "node:assert/strict";
import test from "node:test";
import { openPage, settleWelcome, startClientHarness } from "./fixture.mts";

for (const mount of ["", "/migration"]) {
  test("Sharing preferences and authorization at " + (mount || "/"), { timeout: 90_000 }, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount, { seedFeed: true });
    const page = await browser.newPage();
    page.setDefaultTimeout(7000);
    const teamSignIn = 'main a[data-sign-in="team"]';
    for (const route of ["/authorization", "/me/sharing"]) {
      const response = await openPage(page, publicUrl + route);
      assert.equal(response.status(), 200, "Open " + route + " anonymously");
      assert.match(response.headers()["cache-control"], /no-store/);
      const signIn = await page.$eval(teamSignIn, a => a.href);
      assert.equal(new URL(signIn).searchParams.get("return_to"), mount + route);
    }
    await Promise.all([page.waitForNavigation(), page.locator(teamSignIn).click()]);
    await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click("button[name=account][value=owner]")]);
    await settleWelcome(page);
    await page.waitForSelector(".sharing-defaults-form");
    const endpoint = publicUrl + "/api/v1/me/sharing/preferences?tenantId=transport-feed-team";
    const read = () => page.evaluate(async url => (await fetch(url)).json(), endpoint);
    assert.equal((await read()).inherited, true);
    await page.click(".ds-choice:nth-of-type(2) [role=radio]");
    await page.click(".sharing-defaults-actions button[type=submit]");
    await page.waitForSelector(".sharing-defaults-form [role=status]");
    assert.equal((await read()).inherited, false);
    await page.reload();
    await page.waitForSelector(".ds-choice:nth-of-type(2) [role=radio][aria-checked=true]");
    await page.click(".sharing-defaults-actions button[type=button]");
    await page.click(".sharing-defaults-actions button[type=submit]");
    await page.waitForSelector(".sharing-defaults-form [role=status]");
    assert.equal((await read()).inherited, true);

    const response = await openPage(page, publicUrl + "/authorization");
    assert.equal(response.status(), 200);
    await page.waitForSelector(".authorization-type");
    await page.waitForSelector(".authorization-resource option:nth-child(2)");
    await page.type(".authorization-find", "Owned 00");
    const resource = ".authorization-resource";
    await page.waitForFunction(selector => {
      const choices = (document.querySelector(selector)! as HTMLSelectElement).options;
      return choices.length === 2 && choices[1].text.includes("fixture-owned-00");
    }, {}, resource);
    const id = await page.$eval(resource, el => [...(el as HTMLSelectElement).options].find(item => item.text.includes("fixture-owned-00"))!.value);
    await page.select(resource, id);
    assert.ok(await page.$eval(".authorization-reason button", el => el.disabled));
    await page.type(".authorization-reason input", "Review the fixture owner's assignments");
    await page.click(".authorization-reason button");
    await page.waitForSelector(".authorization-empty, .authorization-list");
    assert.equal(await page.$(".ds-settings-main [role=alert]"), null);
    await page.select(".authorization-type", "tenant");
    await page.waitForSelector(".authorization-panel", {hidden:true});
    assert.ok(await page.$eval(".authorization-reason button", el => el.disabled));
  });
}
