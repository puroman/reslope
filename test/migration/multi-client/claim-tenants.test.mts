import assert from "node:assert/strict";
import test from "node:test";
import { openPage, settleWelcome, signedOutContext, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";

async function signIn(page: Page, base: string, route: any, user = "owner") {
  const path = new URL(base).pathname.replace(/\/$/, "") + (route === "/me/claim" ? "/account?tab=claim" : route);
  await openPage(page, base + route);
  const signIn = 'main a[data-sign-in="team"]';
  const login = await page.$eval(signIn, (a: any) => a.href);
  assert.equal(new URL(login).searchParams.get("return_to"), path);
  await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.locator(signIn).click()]);
  await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click('button[name=account][value="' + user + '"]')]);
  await settleWelcome(page);
}

// One button reads everything again, without loading the page.
async function retryLookup(page: Page, base: string, path: string, found: string) {
  let attempts = 0, documents = 0;
  const intercept = (request: any) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents++;
    if (request.url() === base + path && ++attempts < 3) {
      return request.respond({ status: 503, contentType: "application/json", body: "{}" });
    }
    return request.continue();
  };
  await page.setRequestInterception(true);
  page.on("request", intercept);
  try {
    await openPage(page, base + "/account#claim=old-site");
    const button = 'main [data-tone=danger] ::-p-aria([name="Try again"][role="button"])';
    for (let n = 1; n <= 2; n++) {
      await page.waitForSelector(button, { visible: true });
      assert.equal(await page.$(found), null);
      const response = page.waitForResponse((r: any) => r.url() === base + path);
      await page.locator(button).click();
      assert.equal((await response).status(), n === 1 ? 503 : 200);
    }
    await page.waitForSelector(found);
    await page.waitForSelector(button, { hidden: true });
    assert.deepEqual({ attempts, documents }, { attempts: 3, documents: 1 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  } finally {
    page.off("request", intercept);
    await page.setRequestInterception(false);
  }
}

for (const mount of ["", "/migration"]) {
  test("Claim an artifact from its creating browser at " + (mount || "/"), async t => {
    if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires an isolated anonymous-publishing fixture");
    const { browser, publicUrl, database, owner } = await startClientHarness(t, mount, { seedFeed: true, allowAnonymousPublish: true });
    const page = await browser.newPage();
    page.setDefaultTimeout(7000);
    await openPage(page, publicUrl + "/me/claim");
    await page.waitForSelector('main a[data-sign-in="team"]');
    const record = await page.evaluate(async base => {
      const body = new FormData();
      body.set("mode", "paste");
      body.set("title", "Browser draft");
      body.set("html", "<h1>Before sign-in</h1>");
      const response = await fetch(base + "/api/v1/artifacts", { method: "POST", body });
      if (!response.ok) throw Error("Fixture publication returned " + response.status);
      const { slug, versionId } = await response.json();
      return { slug, versionId };
    }, publicUrl);
    const stored = async () => (await database.pool.query("SELECT owner_id,tenant_id,anon_owner_id IS NOT NULL AS browser,current_version_id FROM sites WHERE slug=$1", [record.slug])).rows[0];
    const original = await stored();
    assert.equal(original.owner_id, null);
    assert.equal(original.browser, true);
    const other = await signedOutContext(browser, publicUrl);
    try {
      const observer = await other.newPage();
      await signIn(observer, publicUrl, "/me/claim");
      await observer.waitForSelector("#new-artifacts select");
      await observer.waitForNetworkIdle();
      assert.equal(await observer.$("#browser"), null);
    } finally { await other.close(); }
    await signIn(page, publicUrl, "/me/claim");
    await page.waitForSelector("#browser .claim-submit");
    assert.match(await page.$eval("#browser", el => el.textContent), /1 artifact from before you signed in.*Browser draft/);
    await openPage(page, publicUrl + "/me#claim=" + record.slug);
    await page.waitForSelector('#feed-scope-owned[aria-current=true]');
    await page.setViewport({ width: 390, height: 844 });
    await retryLookup(page, publicUrl, "/api/v1/me/adopt", "#browser .claim-submit");
    assert.deepEqual(await stored(), original, "An old bookmark cannot claim an artifact");
    await page.locator(".claim-submit").click();
    await page.waitForSelector(".claim-success");
    assert.deepEqual(await stored(), { owner_id: owner.id, tenant_id: "transport-feed-team", browser: false, current_version_id: original.current_version_id });
    await page.click(".claim-success a");
    await page.waitForSelector('[data-artifact-id="' + record.slug + '"]');
    await openPage(page, publicUrl + "/me/claim");
    await page.waitForSelector("#new-artifacts select");
    await page.waitForNetworkIdle();
    assert.equal(await page.$("#browser"), null);
    t.diagnostic("Claimed " + record.slug + " at unchanged revision " + original.current_version_id);
  });

  test("Workspace name and membership for both roles at " + (mount || "/"), async t => {
    if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires isolated tenant roles");
    const { browser, publicUrl, database, owner } = await startClientHarness(t, mount, { seedFeed: true });
    const page = await browser.newPage();
    page.setDefaultTimeout(7000);
    await signIn(page, publicUrl, "/account", "collaborator");
    /** Asks with the session of the person who is signed in on that page. */
    const api = (from: Page, path: string, method = "GET", body?: object) => from.evaluate(async (url, method, body) => {
      const response = await fetch(url, { method, ...(body && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
      return { status: response.status, body: await response.json().catch(() => null) };
    }, publicUrl + "/api/v1/tenants/transport-feed-team" + path, method, body);
    const roles = async (from: Page) => Object.fromEntries((await api(from, "/members")).body.members.map((member: { display_name: string; role: string }) => [member.display_name, member.role]));
    const { rows: [{ id: collaborator }] } = await database.pool.query("SELECT id FROM users WHERE display_name='Fixture Collaborator'");
    assert.equal((await api(page, "", "PATCH", { name: "Not allowed" })).status, 403);
    assert.equal((await api(page, "/members")).status, 403);
    assert.equal((await api(page, "/members", "PUT", { userId: collaborator, role: "admin" })).status, 403);
    await database.pool.query("INSERT INTO role_bindings(id,subject_type,subject_user_id,resource_type,resource_tenant_id,role_id,created_by,created_at,updated_at) VALUES('tenant-fixture-admin','user',$1,'tenant','transport-feed-team','tenant-admin',$1,$2,$2)", [owner.id, Date.now()]);
    const adminContext = await signedOutContext(browser, publicUrl);
    try {
      const admin = await adminContext.newPage();
      admin.setDefaultTimeout(7000);
      await signIn(admin, publicUrl, "/account");
      await admin.waitForSelector("#new-artifacts select");
      assert.equal(await admin.$('main a[href*="/tenants"], main a[href*="/admin"]'), null);
      assert.equal((await api(admin, "", "PATCH", { name: "Renamed fixture" })).status, 200);
      assert.equal((await database.pool.query("SELECT name FROM tenants WHERE id='transport-feed-team'")).rows[0].name,"Renamed fixture");
      assert.equal((await api(admin, "/members", "PUT", { userId: collaborator, role: "admin" })).status, 200);
      assert.equal((await roles(admin))["Fixture Collaborator"], "admin");
      assert.equal((await api(page, "/members")).status, 200, "the new administrator reads the members too");
    } finally { await adminContext.close(); }
  });
}
