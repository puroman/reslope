import assert from "node:assert/strict";
import test from "node:test";
import { openPage, startClientHarness } from "./fixture.mts";

const screens = [
  ["/admin", ".ds-stats", "Overview"],
  ["/admin/users", 'table[aria-label="Users"]:not([aria-hidden]) tbody th[scope=row]', "Users"],
  ["/admin/tenants", 'table[aria-label="Tenant management"] tbody th a', "Tenant management"],
  ["/admin/sites", 'table[aria-label="Sites"] tbody th a', "Sites"],
  ["/admin/authorization", ".authorization-type", "Authorization"],
  ["/admin/settings", ".ds-row select", "Settings"],
  ["/admin/system", ".admin-line", "System"],
];

for (const mount of ["", "/migration"]) {
  test("Platform administrator screens at " + (mount || "/"), {timeout:120000}, async t => {
    if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires isolated operator and member identities");
    const { browser, publicUrl, database, operatorToken } = await startClientHarness(t, mount, {seedFeed:true, operatorFixture:true});
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    page.setDefaultTimeout(7000);
    const login = async (who: any) => {
      await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({return_to:mount + "/"}));
      await Promise.all([page.waitForNavigation(), page.click('button[name=account][value="' + who + '"]')]);
    };
    async function gate() {
      for (const route of [...screens.map(([route]) => route), "/admin/tenants/init"]) {
        const response = await page.goto(publicUrl + route);
        assert.equal(response!.status(),404,route);
        assert.match(response!.headers()["cache-control"],/no-store/);
        assert.equal(await page.$(".ds-settings-layout"),null);
      }
    }
    await gate();
    const operatorRead = await fetch(publicUrl + "/admin", { headers: { authorization: "Bearer " + operatorToken } });
    assert.equal(operatorRead.status,200);
    const operatorHtml = await operatorRead.text();
    assert.ok(operatorHtml.includes("ds-settings-side"));
    assert.ok(!operatorHtml.includes(operatorToken!));
    assert.match(operatorRead.headers.get("vary")!,/Authorization/);
    await login("collaborator");
    await gate();
    await login("owner");
    await page.locator(".app-account .account-trigger > button").click();
    await page.waitForSelector(`[role=menu] a[href="${mount}/admin"]`, { visible: true });
    for (const [route, selector, title] of screens) {
      await openPage(page,publicUrl + route);
      await page.waitForSelector(selector);
      assert.equal(await page.$eval(".ds-settings-title", el=>el.textContent),title);
      assert.equal(await page.$eval(".ds-settings-side a[aria-current=page]", a=>new URL(a.href).pathname),mount + route);
      assert.equal(await page.$(".ds-settings-main [role=alert]"),null);
    }
    async function checkMenu(trigger: any, action: any) {
      await page.locator(`button[aria-label="${trigger}"]`).click();
      const item = await page.waitForSelector(`[role=menu][data-open] ::-p-aria([name="${action}"][role="menuitem"])`, { visible: true });
      assert.equal(await item!.evaluate(el => el.getAttribute("aria-disabled")), null);
      await page.keyboard.press("Escape");
      await page.waitForSelector('[role=menu][data-open]', { hidden: true });
    }
    await openPage(page,publicUrl + "/admin/sites");
    await checkMenu("Actions for Public release", "Take down");
    await database.pool.query("UPDATE sites SET owner_id=NULL WHERE title='Public release'");
    await page.reload();
    await page.locator('button[aria-label="Actions for Public release"]').click();
    await page.locator('[role=menu][data-open] ::-p-aria([name="Assign owner"][role="menuitem"])').click();
    await page.locator("form.admin-form input[type=email]").fill("member@team.example.test");
    await page.locator('[role=dialog] ::-p-aria([name="Assign owner"][role="button"])').click();
    await page.waitForSelector("form.admin-form", { hidden: true });
    const { rows } = await database.pool.query("SELECT u.email FROM sites s JOIN users u ON u.id=s.owner_id WHERE s.title='Public release'");
    assert.deepEqual(rows, [{ email: "member@team.example.test" }]);
    for (const [label, state] of [["Taken down","taken_down"],["Deleted","deleted"]]) {
      const filter = `[role=radiogroup][aria-label="Site state"] [role=radio][aria-label="${label}"]`;
      const [loaded] = await Promise.all([
        page.waitForResponse(r=>new URL(r.url()).pathname===mount+"/api/v1/admin/artifacts" && new URL(r.url()).searchParams.get("state")===state),
        page.locator(filter).click(),
      ]);
      assert.equal(loaded.status(),200);
      await page.waitForSelector('.ds-table tbody td[colspan]');
      assert.equal(await page.$eval(filter, el => el.getAttribute("aria-checked")), "true");
    }
    await openPage(page, publicUrl + "/admin/sites");
    let releaseOlder!: () => void;
    const holdOlder = (request: any) => {
      if (new URL(request.url()).searchParams.get("q") === "Owned 0") releaseOlder = () => request.continue();
      else request.continue();
    };
    await page.setRequestInterception(true);
    page.on("request", holdOlder);
    const listed = () => page.$$eval('table[aria-label="Sites"] tbody th a', links => links.map(link => link.textContent));
    const older = page.waitForResponse(response => new URL(response.url()).searchParams.get("q") === "Owned 0");
    await page.type('input[aria-label="Search sites"]', "Owned 01");
    await page.waitForFunction(() => document.querySelectorAll('table[aria-label="Sites"] tbody th a').length === 1);
    releaseOlder();
    await (await older).text();
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.deepEqual(await listed(), ["Owned 01"], "An older answer leaves the newer search alone");
    page.off("request", holdOlder);
    await page.setRequestInterception(false);
    const frame = async () => {
      await openPage(page, publicUrl + "/s/" + slug);
      return (await (await page.waitForSelector("main iframe[src]"))!.contentFrame())!.waitForSelector("h1").then(h1 => h1!.evaluate(() => document.baseURI));
    };
    const { slug } = await page.evaluate(async url => (await fetch(url, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Before rotation", visibility: "private", html: "<h1>Private</h1>" }) })).json(), publicUrl + "/api/v1/publications");
    const issued = await frame();
    assert.equal((await fetch(issued)).status, 200);
    await openPage(page, publicUrl + "/admin/settings");
    await page.locator('main ::-p-aria([name="Rotate preview key"][role="button"])').click();
    assert.equal((await fetch(issued)).status, 200, "rotation waits for the confirmation");
    await page.locator('::-p-aria([name="Confirm rotation"][role="button"])').click();
    await page.waitForFunction(() => document.body.textContent.includes("Preview key rotated."));
    assert.equal((await fetch(issued)).status, 404);
    assert.equal((await fetch(await frame())).status, 200);
    await openPage(page,publicUrl + "/admin/users");
    await checkMenu("Actions for collaborator@team.example.test", "Disable");
    await openPage(page,publicUrl + "/admin/tenants");
    await checkMenu("Actions for init", "Rename");
    await page.locator('main ::-p-aria([name="Create tenant"][role="button"])').click();
    const createDialog = '[role=dialog]:has(form.tenant-form)';
    await page.waitForSelector(createDialog + " input", { visible: true });
    await page.keyboard.press("Escape");
    await page.waitForSelector(createDialog, { hidden: true });
    await page.locator(`table a[href="${mount}/admin/tenants/init"]`).click();
    await page.waitForSelector('[role=tabpanel] .sharing-defaults-form button[type=submit]', { visible: true });
    assert.equal(new URL(page.url()).pathname,mount + "/admin/tenants/init");
    assert.equal(await page.$eval(".ds-settings-title",e=>e.textContent),"init");

    // A system workspace disabled by an earlier installation must have a way back.
    await database.pool.query("UPDATE tenants SET disabled_at=1 WHERE id='init'");
    await page.setViewport({ width: 390, height: 844 });
    await openPage(page, publicUrl + "/admin/tenants");
    await checkMenu("Actions for init", "Enable tenant");
    await page.locator(`table a[href="${mount}/admin/tenants/init"]`).click();
    const enable = '::-p-aria([name="Enable tenant"][role="button"])';
    await page.locator(".tenant-settings-sections " + enable).click();
    await page.locator("[role=dialog] " + enable).click();
    await page.waitForSelector("[role=dialog]", { hidden: true });
    await page.waitForSelector(".tenant-settings-sections " + enable, { hidden: true });
    await page.reload();
    await page.waitForSelector(".tenant-settings-sections");
    assert.equal(await page.$(".tenant-settings-sections " + enable), null);
    assert.equal(await page.$('.tenant-settings-sections ::-p-aria([name="Disable tenant"][role="button"])'), null);
    assert.equal((await database.pool.query("SELECT disabled_at FROM tenants WHERE id='init'")).rows[0].disabled_at, null);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  });
}
