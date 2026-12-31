import assert from "node:assert/strict";
import test from "node:test";
import { openPage, openReaderMore, readerItem, settleWelcome, startClientHarness } from "./fixture.mts";

for (const mount of ["", "/migration"]) {
  test("start from a task, open the private artifact and save a personal template at " + (mount || "/"), { timeout: 90_000 }, async t => {
    const { browser, database, publicUrl } = await startClientHarness(t, mount);
    const page = await browser.newPage();
    page.setDefaultTimeout(12_000);
    await page.setViewport(mount ? { width: 390, height: 844, isMobile: true, hasTouch: true } : { width: 1366, height: 850 });
    await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
    await Promise.all([page.waitForNavigation(), page.click('button[name=account][value=owner]')]);
    await settleWelcome(page);
    const button = (name: string) => page.locator(`::-p-aria([name="${name}"][role="button"])`);
    if (mount) {
      await page.locator(".app-toggle [aria-controls=feed-filters]").click();
      await page.locator(".app-side-tools button").click();
    }
    // The search of the library finds templates too.
    await page.locator('input[aria-label="Search artifacts"]').fill("track sales opportunities");
    await page.locator('main ::-p-aria([name="Sales CRM"][role="link"])').click();
    const preview = await page.waitForSelector('iframe[title="Template preview"]');
    assert.equal(await preview!.evaluate(el => el.getAttribute("sandbox")), "");
    await button("Create private copy").click();
    await page.waitForSelector("[data-artifact-version]");
    const path = new URL(page.url()).pathname;
    assert(path.startsWith(mount + "/s/"));
    const slug = path.split("/").pop()!;
    assert.equal(await page.evaluate(async url => (await (await fetch(url)).json()).access, publicUrl + "/api/v1/artifacts/" + slug + "/sharing"), "private");
    await openReaderMore(page);
    await page.locator(readerItem("Save as template")).click();
    await page.locator('[role=dialog] input[name="title"]').fill("Personal opportunity board");
    await page.locator('[role=dialog] input[type=checkbox]').click();
    await button("Save template").click();
    await page.waitForSelector("[role=dialog]", { hidden: true });
    const listings = await page.evaluate(async url => (await (await fetch(url)).json()).templates, publicUrl + "/api/v1/templates?scope=personal");
    assert.equal(listings[0].title, "Personal opportunity board");
    assert.equal(listings[0].canManage, true);

    // Its card has the author and the date, and its address opens it.
    const { id } = listings[0], card = `main .ds-card:has(a[href$="#templates/${id}"])`;
    await openPage(page, publicUrl + "/#templates");
    await page.waitForSelector(card);
    assert.match(await page.$eval(card + " .ds-card-meta", meta => meta.textContent!), /^Personal · .+ · /);
    await page.locator(card + " a").click();
    await page.waitForFunction(id => location.hash === "#templates/" + id, {}, id);
    const heading = () => page.waitForFunction(() => document.querySelector(".app-heading")?.textContent?.endsWith("Personal opportunity board"));
    await heading();
    await page.reload();
    await heading();
    // Also when it is in another workspace than the one that the person starts in.
    const { rows: [{ user_id: owner }] } = await database.pool.query("SELECT creator_id AS user_id FROM artifact_templates WHERE id=$1", [id]);
    await database.pool.query("INSERT INTO tenants (id, name) VALUES ('elsewhere', 'Other team')");
    await database.pool.query("INSERT INTO tenant_members (tenant_id, user_id) VALUES ('elsewhere', $1)", [owner]);
    await database.pool.query("UPDATE sites SET tenant_id='elsewhere' WHERE id=(SELECT site_id FROM artifact_templates WHERE id=$1)", [id]);
    await database.pool.query("UPDATE artifact_templates SET tenant_id='elsewhere' WHERE id=$1", [id]);
    await page.goto("about:blank");
    await openPage(page, publicUrl + "/#templates/" + id);
    await heading();
    await button("Edit template").click();
    await page.locator('[role=dialog] input[name="title"]').fill("Moved opportunity board");
    await button("Save changes").click();
    await page.waitForFunction(() => document.querySelector(".app-heading")?.textContent?.endsWith("Moved opportunity board"));
  });
}
