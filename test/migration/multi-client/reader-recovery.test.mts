import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { installCli } from "./cli.mts";
import { approveDevice, assertPreviewFrame, openPage, settleWelcome, signedOutContext, startClientHarness } from "./fixture.mts";
import { feedAccounts, type FeedAccount } from "../../../apps/api/test/feed-fixture.mts";

for (const mount of ["", "/migration"]) {
  test(`Reader preserves sign-in and latest-version recovery at ${mount || "/"}`, { timeout: 120_000 }, async t => {
    assert.ok(!process.env.RESLOPE_MULTI_CLIENT_URL, "Requires disposable private fixture roles");
    const { browser, directory, oidc, publicUrl } = await startClientHarness(t, mount);
    const owner = await browser.newPage();
    const cli = await installCli(directory, publicUrl);
    await approveDevice(t, owner, cli, publicUrl, oidc);
    const file = join(directory, "recovery.html"), heading = "Confidential recovery fixture";
    await writeFile(file, `<!doctype html><h1>${heading}</h1>`);
    const { slug, versionId } = await cli.run("publish", file, "--title", heading, "--visibility", "private", "--operation-key", randomUUID());
    const resource = "/s/" + slug;
    const reader = publicUrl + resource;

    const found = await fetch(publicUrl + "/api/v1/artifacts/" + slug);
    assert.equal(found.status, 404);
    assert.doesNotMatch(await found.text(), /Confidential recovery fixture/);
    const social = await fetch(reader, { headers: { "User-Agent": "Slackbot-LinkExpanding 1.0" } });
    assert.equal(social.status, 200);
    assert.doesNotMatch(await social.text(), /Confidential recovery fixture|<iframe/);

    const browserContext = await signedOutContext(browser, publicUrl);
    try {
      const page = await browserContext.newPage();
      page.setDefaultTimeout(12_000);
      await page.setExtraHTTPHeaders({ "Accept-Language": "en-US" });
      const bookmarkQuery = "?comments=all#thread";
      const bookmarked = reader + bookmarkQuery;
      const response = await page.goto(bookmarked, { waitUntil: "domcontentloaded" });
      assert.equal(response!.status(), 403);
      assert.equal(response!.headers()["cache-control"], "private, no-store");
      assert.doesNotMatch(await response!.text(), /Confidential recovery fixture|<iframe/);
      assert.equal(await page.$eval("main h1", el => el.textContent), "Sign in to view");

      const login = async (button: any, account: FeedAccount, switching: any, address = bookmarked) => {
        const signIn = page.waitForRequest(request => new URL(request.url()).pathname === mount + "/api/auth/login", { timeout: 10_000 });
        await page.locator(`main ::-p-aria([name="${button}"][role="button"])`).click();
        const query = new URL((await signIn).url()).searchParams;
        assert.equal(query.get("return_to"), address.slice(new URL(publicUrl).origin.length));
        assert.equal(query.get("switch_account"), switching ? "1" : null);
        const actor = `button[name="account"][value="${account}"]`;
        await page.waitForSelector(actor);
        const [result] = await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click(actor)]);
        await settleWelcome(page);
        assert.equal(page.url(), address);
        return result;
      };
      assert.equal((await login("Sign in", "team", false))!.status(), 403);
      assert.equal(await page.$eval("main h1", el => el.textContent), "Access denied");
      assert.match(await page.$eval("main", el => el.innerText), /You are signed in as member@team\.example\.test\./);
      assert.deepEqual(await page.$$eval("main :is(a, button)", ways => ways.map(way => way.textContent)), ["Switch account", "Back to home"]);

      const logout = page.waitForResponse(response => new URL(response.url()).pathname === mount + "/api/v1/auth/logout");
      assert.equal((await login("Switch account", "owner", true))!.status(), 200);
      assert.equal((await logout).status(), 200);
      await assertPreviewFrame(page, { publicUrl, slug, versionId, heading });

      const missing = await openPage(page, reader + "?version=missing-fixture-revision");
      assert.equal(missing.headers()["x-robots-tag"], "noindex, nofollow");
      assert.equal(await page.$eval("main h1", el => el.textContent), "Version not found");
      assert.equal(await page.$('iframe'), null);
      const recover = await page.locator('main ::-p-aria([name="Open current version"][role="link"])').waitHandle();
      assert.equal(await recover.evaluate(link => (link as HTMLAnchorElement).href), reader);
      await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), recover.click()]);
      await assertPreviewFrame(page, { publicUrl, slug, versionId, heading });

      const unknown = await page.goto(publicUrl + "/s/missing-fixture-artifact");
      assert.equal(unknown!.status(), 404);
      assert.equal(await page.$eval("main h1", el => el.innerText), "Page not found");
      assert.deepEqual(await page.$$eval("main a", links => links.map(link => link.innerText)), ["Back to home"]);
      assert.doesNotMatch(await unknown!.text(), /Confidential recovery fixture|<iframe/);

      // Reslope's own app: one short page, which another account gets for the same request.
      const width = page.viewport();
      await page.setViewport({ width: 390, height: 664 });
      for (const [device, redirect_uri] of [["phone", "dev.reslope.app:/signed-in"], ["computer", "http://127.0.0.1:4777/signed-in"]]) {
        const request = publicUrl + "/oauth/authorize?" + new URLSearchParams({ client_id: "reslope-app", redirect_uri, response_type: "code",
          scope: "openid email artifacts:read session", resource: publicUrl + "/api", state: "a+b/c=&d", code_challenge: "x".repeat(43), code_challenge_method: "S256" });
        const shown = async (name: string) => {
          assert.equal(await page.$eval("main h1", el => el.textContent), `Approve Reslope on this ${device}?`);
          assert.match(await page.$eval("main header", el => el.textContent), new RegExp(`You are signed in as ${name}\\.`));
          assert.ok(await page.$$eval("main button", all => all.length === 3 && all.every(button => button.getBoundingClientRect().bottom <= innerHeight)));
        };
        await page.goto(request);
        await shown(feedAccounts.owner.displayName);
        assert.equal((await login("Switch account", "team", true, request))!.status(), 200);
        await shown(feedAccounts.team.displayName);
        await login("Switch account", "owner", true, request);
      }
      await page.setViewport(width);
    } finally { await browserContext.close(); }
  });
}
