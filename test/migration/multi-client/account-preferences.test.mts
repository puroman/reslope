import assert from "node:assert/strict";
import test from "node:test";
import { openPage, settleWelcome, startClientHarness } from "./fixture.mts";

for (const mount of ["", "/migration"]) {
  test("Sharing preferences at " + (mount || "/"), { timeout: 90_000 }, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount, { seedFeed: true });
    const page = await browser.newPage();
    page.setDefaultTimeout(7000);
    const teamSignIn = 'main a[data-sign-in="team"]';
    const response = await openPage(page, publicUrl + "/me/sharing");
    assert.match(response.headers()["cache-control"], /no-store/);
    assert.equal(new URL(await page.$eval(teamSignIn, a => a.href)).searchParams.get("return_to"), mount + "/account?tab=sharing");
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
  });
}
