import assert from "node:assert/strict";
import test from "node:test";
import { installCli } from "./cli.mts";
import { approveDevice, openPage, startClientHarness } from "./fixture.mts";

for (const mount of ["", "/migration"]) {
  test(`Device activation workspace and approval at ${mount || "/"}`, { timeout: 120_000 }, async t => {
    const { browser, directory, oidc, publicUrl } = await startClientHarness(t, mount);
    const page = await browser.newPage();
    page.setDefaultTimeout(12_000);
    const activation = publicUrl + "/activate";
    const response = await openPage(page, activation + "?code=TEST-0000");
    assert.equal(response.headers()["x-frame-options"], "DENY");
    assert.equal(response.headers()["content-security-policy"], "frame-ancestors 'none'");
    assert.match(response.headers()["cache-control"], /private, no-store/);
    await page.waitForSelector('header a[aria-label="Reslope home"]');
    assert.equal(await page.$eval("main h1", el => el.textContent), "Sign in to complete device authorization");
    assert.match(await page.$eval("main", el => el.innerText), /Sign-in required/);
    const signIn = new URL(await page.$eval('main a[href*="/api/auth/login"]', el => el.href));
    assert.equal(signIn.pathname, mount + "/api/auth/login");
    assert.equal(signIn.searchParams.get("return_to"), mount + "/activate?code=TEST-0000");
    assert.equal(await page.$eval('footer ::-p-aria([name="Help & docs"][role="link"])', el => (el as HTMLAnchorElement).href), publicUrl + "/for-agents");
    assert.equal(await page.$("main form"), null);

    const cli = await installCli(directory, publicUrl);
    await approveDevice(t, page, cli, publicUrl, oidc);
    assert.equal(await page.$eval('main [role="status"]', el => el.textContent), "Authorized");
    const usedCode = new URL(page.url()).searchParams.get("code");
    const account = 'main ::-p-aria([name="account page"][role="link"])';
    assert.equal(await page.$eval(account, el => (el as HTMLAnchorElement).href), publicUrl + "/account?tab=tokens");
    await page.locator(account).click();
    await page.waitForSelector('nav[aria-label="Settings"] a[href$="/account?tab=tokens"][aria-current="page"]', { visible: true });

    await openPage(page, publicUrl + "/account?tab=uploads");
    await openPage(page, activation);
    await page.waitForSelector('::-p-aria([name="Fixture Owner"][role="button"])', { visible: true });
    assert.equal(await page.$eval("main h1", el => el.textContent), "Allow this session to publish as you?");
    const code = 'input[name="user_code"]';
    const allow = 'form:has(input[name="user_code"]) button[type="submit"]';
    assert.equal(await page.$eval(code, el => el.labels![0].textContent), "Authorization code");
    assert.equal(await page.$eval(allow, el => el.disabled), true);
    await page.locator(code).fill(usedCode!);
    const [rejected] = await Promise.all([
      page.waitForResponse(r => r.url() === publicUrl + "/api/v1/device/approve" && r.request().method() === "POST"),
      page.locator(allow).click(),
    ]);
    assert.equal(rejected.status(), 404);
    await page.waitForSelector('main [role="alert"]', { visible: true });
    assert.equal(await page.$eval('main [role="alert"]', el => (el as HTMLElement).innerText), "The code is invalid, expired or already used.");
    assert.equal(await page.$eval(code, el => el.value), usedCode);
    assert.equal(await page.$eval(allow, el => el.disabled), false);
    await page.locator('main ::-p-aria([name="Go back"][role="button"])').click();
    await page.waitForFunction(expected => location.href === expected, {}, publicUrl + "/account?tab=uploads");
  });
}
