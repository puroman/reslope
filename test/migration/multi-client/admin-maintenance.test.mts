import assert from "node:assert/strict";
import { access, mkdir, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { openPage, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";
import type { FeedAccount } from "../../../apps/api/test/feed-fixture.mts";

async function signIn(page: Page, publicUrl: string, mount: string, account: FeedAccount) {
  await page.bringToFront();
  await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
  await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.locator(`button[name=account][value=${account}]`).click()]);
}

function browserPost(page: Page, url: any, body: any) {
  return page.evaluate(async ({ url, body }: { url: any; body: any }) => {
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return response.status;
  }, { url, body });
}

async function orphan(directory: string, version: any, old = true) {
  const tree = join(directory, "storage", "sites", "maintenance-fixture", version);
  const file = join(tree, "index.html");
  await mkdir(tree, { recursive: true });
  await writeFile(file, "<title>Unreferenced fixture</title>");
  if (old) {
    const past = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await utimes(tree, past, past);
  }
  return file;
}

for (const mount of ["", "/migration"]) {
  test(`Operator maintenance and direct reconcile at ${mount || "/"}`, { timeout: 90_000 }, async t => {
    if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires disposable storage");
    const { browser, database, directory, operatorToken, publicUrl } = await startClientHarness(t, mount, { operatorFixture: true });
    const owner = await browser.newPage();
    owner.setDefaultTimeout(12_000);
    await signIn(owner, publicUrl, mount, "owner");
    const oldFile = await orphan(directory, "maintenance-old");
    const inFlight = await orphan(directory, "maintenance-recent", false);
    const maintenanceUrl = publicUrl + "/api/v1/admin/maintenance";
    const reconcileUrl = publicUrl + "/api/v1/admin/reconcile";
    const payload = { task: "reconcile", dryRun: true };

    await openPage(owner, publicUrl + "/admin/system");
    await owner.waitForSelector(".admin-line");
    const maintenancePost = (request: any) => request.url() === maintenanceUrl && request.method() === "POST";
    const runButton = (label: string) => owner.locator(`::-p-xpath(//span[contains(@class, "ds-row-title") and text()="${label}"]/ancestor::div[contains(@class, "ds-row-item")][1]//button)`);
    async function runJob(button: any, resultLabel: any) {
      const [response] = await Promise.all([
        owner.waitForResponse(response => maintenancePost(response.request())),
        button.click(),
      ]);
      assert.equal(response.status(), 200, resultLabel);
      await owner.waitForFunction(label => document.querySelector("[role=status] code")?.textContent.startsWith(label + ": "), {}, resultLabel);
      return (await response.json()).result;
    }
    const dry = await runJob(runButton("Reconcile storage (dry run)"), "reconcile (dry run)");
    assert.deepEqual([dry.dryRun, dry.orphanVersions, dry.skippedByGrace, dry.deletedVersions], [true, 2, 1, 0]);
    await access(oldFile);
    assert.equal((await database.pool.query("SELECT count(*)::int AS n FROM admin_log WHERE action='maintenance.reconcile'")).rows[0].n, 0);

    const outsider = await browser.createBrowserContext();
    try {
      const member = await outsider.newPage();
      member.setDefaultTimeout(12_000);
      await signIn(member, publicUrl, mount, "collaborator");
      assert.equal(await browserPost(member, maintenanceUrl, payload), 401);
      assert.equal(await browserPost(member, reconcileUrl + "?dryRun=1", {}), 401);
    } finally {
      await outsider.close();
    }

    await owner.bringToFront();
    const session = (await owner.browserContext().cookies()).map(cookie => cookie.name + "=" + cookie.value).join("; ");
    const crossOrigin = await fetch(maintenanceUrl, {
      method: "POST", headers: { cookie: session, origin: "https://unrelated.example", "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    assert.equal(crossOrigin.status, 401);

    const deleteOrphans = runButton("Reconcile storage (delete orphans)");
    const confirmation = '[role=alertdialog]';
    let deletionRequests = 0;
    owner.on("request", request => { if (maintenancePost(request)) deletionRequests++; });
    const [first] = await Promise.all([
      Promise.race([
        owner.waitForSelector(confirmation, { visible: true }).then(() => "confirmation"),
        owner.waitForRequest(maintenancePost).then(() => "POST"),
      ]),
      deleteOrphans.click(),
    ]);
    assert.equal(first, "confirmation", "Deleting orphans must ask for confirmation before posting");
    await access(oldFile);
    await owner.keyboard.press("Escape");
    await owner.waitForSelector(confirmation, { hidden: true });
    assert.equal(deletionRequests, 0, "Cancelling must leave storage untouched");
    await access(oldFile);

    await deleteOrphans.click();
    await owner.waitForSelector(confirmation, { visible: true });
    const removed = await runJob(owner.locator(confirmation + ' ::-p-aria([name="Delete orphans"][role="button"])'), "reconcile");
    assert.equal(deletionRequests, 1);
    assert.deepEqual([removed.dryRun, removed.orphanVersions, removed.skippedByGrace, removed.deletedVersions], [false, 2, 1, 1]);
    await assert.rejects(access(oldFile), { code: "ENOENT" });
    await access(inFlight);
    const audit = (await database.pool.query("SELECT actor_kind, actor_user_id, target_id FROM admin_log WHERE action='maintenance.reconcile'")).rows;
    assert.equal(audit.length, 1);
    assert.equal(audit[0].actor_kind, "user");
    assert.ok(audit[0].actor_user_id);
    assert.equal(audit[0].target_id, "reconcile");

    const secondFile = await orphan(directory, "direct-old");
    const token = { authorization: "Bearer " + operatorToken };
    const directDry = await fetch(reconcileUrl + "?dryRun=1", { method: "POST", headers: token });
    assert.equal(directDry.status, 200);
    assert.equal((await directDry.json()).deletedVersions, 0);
    await access(secondFile);
    const direct = await fetch(reconcileUrl, { method: "POST", headers: token });
    assert.equal(direct.status, 200);
    assert.equal((await direct.json()).deletedVersions, 1);
    await assert.rejects(access(secondFile), { code: "ENOENT" });
    await access(inFlight);

    const unsupportedDryRun = await fetch(maintenanceUrl, {
      method: "POST", headers: { ...token, "content-type": "application/json" },
      body: JSON.stringify({ task: "purge-deleted", dryRun: true }),
    });
    assert.equal(unsupportedDryRun.status, 400);
  });
}
