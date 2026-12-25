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
      assert.equal(new URL(signIn).searchParams.get("return_to"), mount + (route === "/me/sharing" ? "/account?tab=sharing" : route));
    }
    await Promise.all([page.waitForNavigation(), page.locator(teamSignIn).click()]);
    await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click("button[name=account][value=owner]")]);
    await settleWelcome(page);
    const audience = "#new-artifacts select:not(:disabled)";
    await page.waitForSelector(audience);
    const endpoint = publicUrl + "/api/v1/me/sharing/preferences?tenantId=transport-feed-team";
    const read = () => page.evaluate(async url => (await fetch(url)).json(), endpoint);
    const shows = (value: string) => page.waitForFunction((selector, value) => (document.querySelector(selector) as HTMLSelectElement)?.value === value, {}, audience, value);
    assert.equal((await read()).inherited, true);
    for (const value of ["private", "inherit"]) {
      const saved = page.waitForResponse(r => r.request().method() === "PUT");
      await page.select(audience, value);
      assert.equal((await saved).status(), 200);
      await shows(value);
      assert.equal((await read()).inherited, value === "inherit");
      await page.reload();
      await shows(value);
    }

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
