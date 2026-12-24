import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import test from "node:test";
import { mountPath, openPage, settleWelcome, startClientHarness } from "./fixture.mts";
import type { Pool } from "pg";
import type { ElementHandle } from "puppeteer-core";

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
    const tokens = 'nav[aria-label="Settings"] a[href$="/account?tab=tokens"]';
    const createToken = '::-p-aria([name="Create personal token"][role="button"])';
    const tokenList = 'section[aria-label="Publish tokens"]';
    const tokenReady = tokenList + " .ds-rows:not([aria-busy=true])";
    assert.equal(await page.$eval("main h1", heading => heading.innerText), "Reslope");
    const html = await response.text();
    assert.match(html, /team\.example\.test/);
    assert.doesNotMatch(html, /Create personal token/);
    assert.equal(await page.$(createToken), null);
    assert.equal(await page.$(tokenList), null);
    const anonymousJobs = await fetch(publicUrl + "/api/v1/uploads/jobs");
    assert.equal(anonymousJobs.status, 200);
    assert.deepEqual(await anonymousJobs.json(), { jobs: [] });
    const signIn = await page.$eval(teamSignIn, a => a.href);
    assert.equal(new URL(signIn).searchParams.get("return_to"), path + "/account?tab=tokens");
    assert.equal(await page.$('main a[data-sign-in="guest"]'), null);
    assert.ok((await page.$eval("main code", el => el.innerText)).includes(publicUrl + "/for-agents.md"));
    await Promise.all([page.waitForNavigation(), page.locator(teamSignIn).click()]);
    const chooseOwner = "button[name=account][value=owner]";
    await page.waitForSelector(chooseOwner);
    await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click(chooseOwner)]);
    await settleWelcome(page);
    await openPage(page, publicUrl + "/for-agents");
    await page.locator('::-p-aria([name="MCP connection"][role="tab"])').click();
    await page.locator('#mcp ::-p-aria([name="Use a token"][role="button"])').click();
    const [account] = await Promise.all([page.waitForNavigation(), page.locator('#mcp a[href$="/account?tab=tokens"]').click()]);
    assert.equal(account!.status(), 200);
    await page.waitForSelector(tokens + '[aria-current="page"]', { visible: true });
    await page.waitForSelector(tokenReady, { visible: true });
    assert.equal(new URL(page.url()).pathname, path + "/account");
    const name = "Account acceptance";
    await page.locator('::-p-aria([name="Token name"][role="textbox"])').fill(name);
    await page.locator(createToken).click();
    const created = 'main [role="status"] code';
    await page.waitForSelector(created, { visible: true });
    const personal = await page.$eval(created, el => el.textContent);
    assert.equal(await bearerStatus(personal), 200);
    const dismiss = '::-p-aria([name="Dismiss token"][role="button"])';
    await page.locator(dismiss).click();
    await page.waitForSelector(dismiss, { hidden: true });
    assert.equal(await page.$(created), null);
    const tokenTitles = tokenList + " .ds-row-title";
    const revoke = await page.waitForFunction((selector, name) => {
      const title = [...document.querySelectorAll(selector)].find(el => (el as HTMLElement).innerText === name);
      const button = title?.closest(".ds-row-item")?.querySelector("button");
      return button?.checkVisibility() && !button.disabled ? button : null;
    }, {}, tokenTitles, name);
    const [revoked] = await Promise.all([
      page.waitForResponse(r => r.url().startsWith(publicUrl + "/api/v1/me/tokens/") && r.request().method() === "DELETE"),
      (revoke.asElement() as ElementHandle<Element>).click(),
    ]);
    assert.equal(revoked.status(), 200);
    await page.waitForFunction((selector, name) =>
      ![...document.querySelectorAll(selector)].some(el => (el as HTMLElement).innerText === name), {}, tokenTitles, name);
    assert.equal(await bearerStatus(personal), 401);
    await page.locator('nav[aria-label="Settings"] a[href$="/account?tab=connections"]').click();
    const apps = 'section[aria-label="Connected applications"]';
    const disconnect = apps + ' ::-p-aria([name="Disconnect"][role="button"])';
    await page.waitForSelector(disconnect, { visible: true });
    assert.match(await page.$eval(apps, el => el.innerText), /Account fixture/);
    assert.equal(await bearerStatus(access), 200);
    await page.locator(disconnect).click();
    await page.waitForFunction(selector => (document.querySelector(selector) as HTMLElement)?.innerText.includes("No applications are connected."), {}, apps);
    assert.equal(await bearerStatus(access), 401);
    await page.goBack();
    await page.waitForSelector(tokens + '[aria-current="page"]', { visible: true });
    await page.locator('nav[aria-label="Settings"] a[href$="/account?tab=uploads"]').click();
    const completed = '[data-job-id="ver_account_completed"]';
    const artifact = completed + ' ::-p-aria([name="View artifact"][role="link"])';
    await page.waitForSelector(artifact, { visible: true });
    const jobs = await page.evaluate(async path => {
      const response = await fetch(path + "/api/v1/uploads/jobs");
      return { status: response.status, states: (await response.json()).jobs.map((job: any) => job.status).sort() };
    }, path);
    assert.deepEqual(jobs, { status: 200, states: ["completed", "failed", "processing"] });
    assert.equal(await page.$eval(artifact, a => (a as HTMLAnchorElement).pathname), path + "/s/fixture-owned-00");
    for (const [label, status] of [["Completed", "completed"], ["Failed", "failed"], ["Processing uploads", "processing"]]) {
      await page.locator(`[aria-label="Filter upload tasks"] [role="radio"][aria-label="${label}"]`).click();
      await page.waitForFunction(id => {
        const rows = document.querySelectorAll("[data-job-id]");
        return rows.length === 1 && (rows[0] as HTMLElement).dataset.jobId === id;
      }, {}, "ver_account_" + status);
    }
    await page.locator('[aria-label="Filter upload tasks"] [role="radio"][aria-label="All"]').click();
    const uploadId = await page.waitForSelector(completed + " code", { visible: true });
    assert.equal(await uploadId!.evaluate(el => (el as HTMLElement).innerText), "ver_account_completed");
    await page.locator(artifact).click();
    await page.waitForSelector("main [data-artifact-version]", { visible: true });
    assert.equal(new URL(page.url()).pathname, path + "/s/fixture-owned-00");
    await openPage(page, publicUrl + "/notifications");
    await page.waitForSelector(".notification-empty", { visible: true });
    assert.equal(await page.$eval(".notification-empty h3", e => e.innerText), "You're all caught up");
    await page.locator('[aria-label="Filter notifications"] [role="radio"][aria-label="Unread"]').click();
    await page.waitForFunction(() => (document.querySelector(".notification-empty h3") as HTMLElement)?.innerText === "No unread notifications");
    const other = await browser.newPage();
    other.setDefaultTimeout(12000);
    await openPage(other, publicUrl + "/account?tab=tokens");
    await other.waitForSelector(tokenReady, { visible: true });
    await page.bringToFront();
    await page.locator('::-p-aria([name="Fixture Owner"][role="button"])').click();
    const [logout] = await Promise.all([
      page.waitForResponse(r => r.url() === publicUrl + "/api/v1/auth/logout" && r.request().method() === "POST"),
      page.locator('::-p-aria([name="Sign out"][role="menuitem"])').click(),
    ]);
    assert.equal(logout.status(), 200);
    await other.waitForFunction(signIn => document.querySelector(signIn)?.checkVisibility(), { polling: 100 }, teamSignIn);
    const remaining = await other.evaluate(selector => ({
      tokenList: Boolean(document.querySelector(selector)),
      forms: document.querySelectorAll("main form").length,
    }), tokenList);
    assert.deepEqual(remaining, { tokenList: false, forms: 0 });
  });
}
