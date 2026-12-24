import assert from "node:assert/strict";
import test from "node:test";
import { feedAccounts } from "../../../apps/api/test/feed-fixture.mts";
import { openReaderMore, openPage, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";
import type { ElementHandle } from "puppeteer-core";

for (const mount of ["", "/migration"]) {
  test("Owner audit and transfer at " + (mount || "/"), { timeout: 90_000 }, async t => {
    const { browser, publicUrl, database } = await startClientHarness(t, mount, { seedFeed: true });
    const slug = "fixture-owned-00", siteId = "site_" + slug;
    await database.pool.query(
      "INSERT INTO admin_log (id, actor_kind, actor_user_id, action, target_kind, target_id, reason, ip, created_at) VALUES ($1,'user',$2,'site.take_down','site',$3,$4,$5,$6)",
      ["local-owner-audit", "private-staff-identity", siteId, "Local review reason", "192.0.2.19", Date.now()],
    );
    const ownerContext = await browser.createBrowserContext();
    const memberContext = await browser.createBrowserContext();
    try {
      const owner = await ownerContext.newPage(), member = await memberContext.newPage();
      for (const [page, account] of [[owner, "owner"], [member, "team"]] as const) {
        await page.setViewport({ width: 1440, height: 960 });
        await openPage(page, publicUrl + "/api/auth/login?return_to=" + encodeURIComponent(mount + "/"));
        await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click(`button[name=account][value=${account}]`)]);
      }
      const readAudit = (page: Page) => page.evaluate(async (url: any) => {
        const response = await fetch(url); return { status: response.status, body: await response.json() };
      }, `${publicUrl}/api/v1/artifacts/${slug}/admin-activity`);
      const otherAudit = await readAudit(member);
      assert.equal(otherAudit.status, 403);
      const audit = await readAudit(owner);
      assert.equal(audit.status, 200);
      assert.deepEqual(audit.body.entries.map(({ action, reason }: { action: any; reason: any }) => ({ action, reason })),
        [{ action: "site.take_down", reason: "Local review reason" }]);
      assert.doesNotMatch(JSON.stringify(audit.body), /private-staff-identity|192\.0\.2\.19/);
      await openPage(owner, `${publicUrl}/s/${slug}`);
      await openReaderMore(owner);
      const activity = await owner.waitForFunction(() => [...document.querySelectorAll('.reader-card .reader-menu-action')]
        .find(element => element.checkVisibility() && element.textContent.trim() === "Administrator activity"));
      await (activity.asElement() as ElementHandle<Element>).click();
      await owner.waitForSelector('[role=dialog] .admin-activity-row');
      assert.match(await owner.$eval('.admin-activity-row', element => element.textContent), /Taken down by an administrator/);
      assert.match(await owner.$eval('.admin-activity-row', element => element.textContent), /Local review reason/);
      await owner.keyboard.press("Escape");
      const transfer = (page: Page, email: any) => page.evaluate(async ({ url, email }: { url: any; email: any }) => {
        const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email }) });
        return { status: response.status, body: await response.json() };
      }, { url: `${publicUrl}/api/v1/artifacts/${slug}/ownership`, email });
      assert.equal((await transfer(member, feedAccounts.team.email)).status, 403);
      const result = await transfer(owner, feedAccounts.team.email);
      assert.equal(result.status, 200);
      const [{ owner_id, edit_token, anon_owner_id }] = (await database.pool.query("SELECT owner_id, edit_token, anon_owner_id FROM sites WHERE id=$1", [siteId])).rows;
      assert.equal(owner_id, result.body.ownerId);
      assert.equal(owner_id, "usr_" + feedAccounts.team.subject);
      assert.equal(edit_token, "");
      assert.equal(anon_owner_id, null);
      assert.equal((await readAudit(member)).status, 200);
      assert.equal((await readAudit(owner)).status, 403);
      const disown = await member.evaluate(url => fetch(url, { method: "DELETE" }).then(async r => ({ status: r.status, body: await r.json() })), `${publicUrl}/api/v1/artifacts/${slug}/ownership`);
      assert.equal(disown.status, 410);
      assert.equal(disown.body.code, "disown_disabled");
    } finally {
      await ownerContext.close();
      await memberContext.close();
    }
  });
}
