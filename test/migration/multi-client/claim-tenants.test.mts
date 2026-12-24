import assert from "node:assert/strict";
import test from "node:test";
import { openPage, settleWelcome, signedOutContext, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";

async function signIn(page: Page, base: string, route: any, user = "owner") {
  const path = new URL(base).pathname.replace(/\/$/, "") + route;
  await openPage(page, base + route);
  const signIn = route === "/tenants" ? 'main a[data-sign-in="team"]' : 'a[aria-label="Sign in / Sign up"]';
  const login = await page.$eval(signIn, (a: any) => a.href);
  assert.equal(new URL(login).searchParams.get("return_to"), path);
  await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.locator(signIn).click()]);
  await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click('button[name=account][value="' + user + '"]')]);
  await settleWelcome(page);
}

// Only the failed lookup should run again. The other settings and the document stay put.
async function retryLookup(page: Page, base: string, path: string, retry: any, destination: any) {
  let attempts = 0, other = 0, documents = 0;
  const intercept = (request: any) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents++;
    if (request.url() === base + path && ++attempts < 3) {
      return request.respond({ status: 503, contentType: "application/json", body: "{}" });
    }
    if (request.url() === base + (path === "/api/v1/tenants" ? "/api/v1/me/adopt" : "/api/v1/tenants")) other++;
    return request.continue();
  };
  await page.setRequestInterception(true);
  page.on("request", intercept);
  try {
    await openPage(page, base + "/account#claim=old-site");
    const button = `[role=alert] button[aria-label="${retry}"]`;
    const link = `nav[aria-label=Settings] a[href$="${destination}"]`;
    for (let n = 1; n <= 2; n++) {
      await page.waitForSelector(button, { visible: true });
      assert.equal(await page.$(link), null);
      const response = page.waitForResponse((r: any) => r.url() === base + path);
      await page.locator(button).click();
      assert.equal((await response).status(), n === 1 ? 503 : 200);
    }
    await page.waitForSelector(link);
    await page.waitForSelector(button, { hidden: true });
    assert.deepEqual({ attempts, other, documents }, { attempts: 3, other: 1, documents: 1 });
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
    await page.waitForSelector(".claim-artifacts [role=alert]");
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
      await observer.waitForFunction(() => document.querySelector(".claim-artifacts")?.textContent.includes("No unclaimed artifacts in this browser."));
      assert.equal(await observer.$(".claim-submit"), null);
    } finally { await other.close(); }
    await signIn(page, publicUrl, "/me/claim");
    await page.waitForSelector(".claim-artifacts .ds-row-item .ds-row-title");
    assert.equal(await page.$eval(".claim-artifacts .ds-row-item .ds-row-title", el => el.textContent), "Browser draft");
    await page.click('.claim-artifacts a[href$="/account"]');
    await page.waitForFunction(() => location.pathname.endsWith("/account"));
    await openPage(page, publicUrl + "/me#claim=" + record.slug);
    await page.waitForSelector('#feed-scope-owned[aria-current=true]');
    await page.setViewport({ width: 390, height: 844 });
    await retryLookup(page, publicUrl, "/api/v1/me/adopt", "Retry checking unclaimed artifacts", "/me/claim");
    assert.deepEqual(await stored(), original, "An old bookmark cannot claim an artifact");
    assert.equal(await page.$('nav[aria-label=Settings] a[href$="/tenants"]'), null);
    await page.locator('nav[aria-label=Settings] a[href$="/me/claim"]').click();
    await page.locator(".claim-submit").click();
    await page.waitForSelector(".claim-success");
    assert.deepEqual(await stored(), { owner_id: owner.id, tenant_id: "transport-feed-team", browser: false, current_version_id: original.current_version_id });
    await page.click(".claim-success a");
    await page.waitForSelector('[data-artifact-id="' + record.slug + '"]');
    await openPage(page, publicUrl + "/me/claim");
    await page.waitForFunction(() => document.querySelector(".claim-artifacts")?.textContent.includes("No unclaimed artifacts in this browser."));
    t.diagnostic("Claimed " + record.slug + " at unchanged revision " + original.current_version_id);
  });

  test("Tenant settings and membership for both roles at " + (mount || "/"), async t => {
    if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires isolated tenant roles");
    const { browser, publicUrl, database, owner } = await startClientHarness(t, mount, { seedFeed: true });
    const page = await browser.newPage();
    page.setDefaultTimeout(7000);
    await signIn(page, publicUrl, "/tenants", "collaborator");
    await page.waitForSelector('.tenant-settings a[href$="/me/sharing"]');
    assert.equal(await page.$(".tenant-settings-sections"), null);
    await database.pool.query("INSERT INTO role_bindings(id,subject_type,subject_user_id,resource_type,resource_tenant_id,role_id,created_by,created_at,updated_at) VALUES('tenant-fixture-admin','user',$1,'tenant','transport-feed-team','tenant-admin',$1,$2,$2)", [owner.id, Date.now()]);
    const adminContext = await signedOutContext(browser, publicUrl);
    try {
      const admin = await adminContext.newPage();
      admin.setDefaultTimeout(7000);
      await signIn(admin, publicUrl, "/tenants");
      await retryLookup(admin, publicUrl, "/api/v1/tenants", "Retry tenant settings access", "/tenants");
      await admin.locator('nav[aria-label=Settings] a[href$="/tenants"]').click();
      await admin.waitForSelector(".tenant-settings-sections .sharing-defaults-form");
      assert.equal(await admin.$eval(".tenant-detail-title h2", el => el.textContent), "Fixture Team");
      await admin.locator('main ::-p-aria([name="Rename"][role="button"])').click();
      const name = '::-p-aria([name="Rename tenant"][role="dialog"]) ::-p-aria([name="Tenant name"][role="textbox"])';
      await admin.locator(name).fill("Renamed fixture");
      await admin.locator('::-p-aria([name="Save tenant changes"][role="button"])').click();
      await admin.waitForFunction(() => document.querySelector(".tenant-detail-title h2")?.textContent === "Renamed fixture");
      assert.equal((await database.pool.query("SELECT name FROM tenants WHERE id='transport-feed-team'")).rows[0].name,"Renamed fixture");
      const members = '::-p-aria([name="Members"][role="tab"])';
      await admin.locator(members).click();
      await admin.waitForSelector(".tenant-members table select");
      assert.equal(await admin.$eval('.tenant-members select[aria-label="Role for Fixture Owner"]', el => el.disabled), true);
      const select = '.tenant-members select[aria-label="Role for Fixture Collaborator"]';
      await admin.select(select, "admin");
      await admin.waitForFunction(() => document.querySelector(".tenant-members [role=status]")?.textContent === "Saved");
      await admin.reload();
      await admin.locator(members).click();
      await admin.waitForFunction(selector => (document.querySelector(selector) as HTMLInputElement)?.value === "admin", {}, select);
      assert.equal(await admin.$eval('.tenant-settings a[href$="/authorization"]', a => new URL(a.href).pathname), mount + "/authorization");
      await page.reload();
      await page.waitForSelector(".tenant-settings-sections");
    } finally { await adminContext.close(); }
  });
}
