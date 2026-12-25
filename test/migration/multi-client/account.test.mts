import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import test from "node:test";
import { mountPath, openPage, settleWelcome, startClientHarness } from "./fixture.mts";
import type { Pool } from "pg";

async function seedAccountRows(pool: Pool, ownerId: any, publicUrl: string) {
  const now = Date.now(), later = now + 3600_000;
  const token = "aho_" + randomBytes(24).toString("base64url");
  const hash = (value: any) => createHash("sha256").update(value).digest("hex");
  const grant = hash(token);
  for (const kind of ["access", "refresh"]) {
    await pool.query(`INSERT INTO oauth_tokens (id, kind, grant_id, user_id, client_id, client_name, scope, resource,
      grant_created_at, created_at, expires_at, absolute_expires_at) VALUES ($1,$2,$3,$4,'account-fixture','Account fixture',
      'artifacts:read',$5,$6,$6,$7,$7)`, [kind === "access" ? grant : hash(grant), kind, grant, ownerId, publicUrl + "/api", now, later]);
  }
  for (const [status, stage, result] of [
    ["completed", "completed", { slug: "fixture-owned-00" }],
    ["processing", "extracting", null],
    ["failed", "failed", null],
  ]) {
    await pool.query(`INSERT INTO package_jobs (version_id, owner_key, title, payload, state, stage, processed, total, result,
      lease_until, available_at, created_at, expires_at) VALUES ($1,$2,$3,'{}',$4,$5,2,4,$6,$7,$7,$8,$7)`,
    ["ver_account_" + status, "u:" + ownerId, "Report package · " + status, status, stage, result && JSON.stringify(result), later, now]);
  }
  return token;
}

for (const mount of ["", "/migration"]) {
  test(`Account tools and notifications at ${mount || "/"}`, { timeout: 120_000 }, async t => {
    if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires its own seeded database");
    const { browser, publicUrl, database, owner } = await startClientHarness(t, mount, { seedFeed: true });
    const access = await seedAccountRows(database.pool, owner.id, publicUrl);
    const path = mountPath(publicUrl), page = await browser.newPage();
    page.setDefaultTimeout(10000);
    const bearerStatus = async (token: string) => (await fetch(publicUrl + "/api/v1/feed", { headers: { authorization: "Bearer " + token } })).status;
    const response = await openPage(page, publicUrl + "/account?tab=tokens");
    assert.match(response.headers()["cache-control"], /no-store/);
    const teamSignIn = 'main a[data-sign-in="team"]';
    const apps = "#apps", newToken = apps + ' ::-p-aria([name="New token"][role="button"])', secret = apps + " .token-secret";
    const revokes = (name: string) => `${apps} ::-p-aria([name="Revoke “${name}”"][role="button"])`;
    /** Asks for the removal of an app or a token and confirms it. */
    const revoke = async (name: string) => {
      await page.locator(revokes(name)).click();
      const [removed] = await Promise.all([
        page.waitForResponse(r => r.url().startsWith(publicUrl + "/api/v1/me/") && r.request().method() === "DELETE"),
        page.locator('[role=dialog] ::-p-aria([name="Revoke"][role="button"]), [role=alertdialog] ::-p-aria([name="Revoke"][role="button"])').click(),
      ]);
      assert.equal(removed.status(), 200);
      await page.waitForSelector(revokes(name), { hidden: true });
    };
    assert.equal(await page.$eval("main h1", heading => heading.innerText), "Reslope");
    const html = await response.text();
    assert.match(html, /team\.example\.test/);
    assert.doesNotMatch(html, /New token/);
    assert.equal(await page.$(apps), null);
    const anonymousJobs = await fetch(publicUrl + "/api/v1/uploads/jobs");
    assert.equal(anonymousJobs.status, 200);
    assert.deepEqual(await anonymousJobs.json(), { jobs: [] });
    const signIn = await page.$eval(teamSignIn, a => a.href);
    assert.equal(new URL(signIn).searchParams.get("return_to"), path + "/account?tab=tokens");
    assert.equal(await page.$('main a[data-sign-in="guest"]'), null);
    assert.equal(await page.$eval('main a[href$="/for-agents"]', a => a.textContent), "Connect an agent");
    await Promise.all([page.waitForNavigation(), page.locator(teamSignIn).click()]);
    const chooseOwner = "button[name=account][value=owner]";
    await page.waitForSelector(chooseOwner);
    await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click(chooseOwner)]);
    await settleWelcome(page);
    await page.waitForFunction(() => document.activeElement?.id === "apps");
    assert.equal(new URL(page.url()).pathname, path + "/account");
    const name = "Account acceptance";
    await page.locator(newToken).click();
    await page.locator('::-p-aria([name="Name"][role="textbox"])').fill(name);
    await page.locator('::-p-aria([name="Create"][role="button"])').click();
    await page.waitForSelector(secret + " code", { visible: true });
    const personal = await page.$eval(secret + " code", el => el.textContent);
    assert.equal(await bearerStatus(personal), 200);
    await page.locator(secret + ' ::-p-aria([name="Done"][role="button"])').click();
    await page.waitForSelector(secret, { hidden: true });
    await revoke(name);
    assert.equal(await bearerStatus(personal), 401);
    assert.equal(await bearerStatus(access), 200);
    await revoke("Account fixture");
    assert.equal(await bearerStatus(access), 401);
    await page.waitForSelector('#uploads [data-job-id="ver_account_failed"]', { visible: true });
    assert.equal((await page.$$("[data-job-id]")).length, 1);
    const jobs = await page.evaluate(async path => {
      const response = await fetch(path + "/api/v1/uploads/jobs");
      return { status: response.status, states: (await response.json()).jobs.map((job: any) => job.status).sort() };
    }, path);
    assert.deepEqual(jobs, { status: 200, states: ["completed", "failed", "processing"] });
    await openPage(page, publicUrl + "/");
    const other = await browser.newPage();
    other.setDefaultTimeout(12000);
    await openPage(other, publicUrl + "/account?tab=tokens");
    await other.waitForSelector(newToken, { visible: true });
    await page.bringToFront();
    await page.locator('::-p-aria([name="Fixture Owner"][role="button"])').click();
    const [logout] = await Promise.all([
      page.waitForResponse(r => r.url() === publicUrl + "/api/v1/auth/logout" && r.request().method() === "POST"),
      page.locator('::-p-aria([name="Sign out"][role="menuitem"])').click(),
    ]);
    assert.equal(logout.status(), 200);
    await other.waitForFunction(signIn => document.querySelector(signIn)?.checkVisibility(), { polling: 100 }, teamSignIn);
    const remaining = await other.evaluate(selector => ({
      apps: Boolean(document.querySelector(selector)),
      forms: document.querySelectorAll("main form").length,
    }), apps);
    assert.deepEqual(remaining, { apps: false, forms: 0 });
  });
}
