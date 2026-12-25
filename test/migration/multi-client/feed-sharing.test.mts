import assert from "node:assert/strict";
import test from "node:test";
import { openPage, openReaderMore, readerItem, signedOutContext, signInAs, startClientHarness } from "./fixture.mts";
import type { FeedAccount } from "../../../apps/api/test/feed-fixture.mts";
import type { ElementHandle, Page } from "puppeteer-core";

const audience = ".unified-audience button";

async function openMenu(page: Page, title: string) {
  const trigger = `button[aria-label="Actions for ${title}"]`;
  await page.waitForSelector("#feed-results[data-ready]");
  await page.locator(trigger).click();
  const menu = "[role=menu][data-open]";
  await page.waitForSelector(menu, { visible: true });
  return page.$$eval(menu + " [role=menuitem]", (items: any) => items.map((item: any) => item.textContent.trim()));
}
const choose = (page: Page, name: string) => page.locator(`[role=menu][data-open] ::-p-aria([name="${name}"][role="menuitem"])`).click();

const roles = [
  { account: "team", scope: "feed", slug: "fixture-team-doc", title: "Team planning", manages: false },
  { account: "collaborator", scope: "collab", slug: "fixture-collaboration", title: "Collaborator handoff", manages: true },
  { account: "team", scope: "collab", slug: "fixture-collaboration", title: "Renamed by collaborator", manages: true, roleId: "site-admin" },
];

for (const mount of ["", "/migration"]) {
  test("Viewers cannot share or rename, and only the owner deletes at " + (mount || "/"), { timeout: 120_000 }, async t => {
    if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires isolated roles");
    const { browser, publicUrl, database, owner } = await startClientHarness(t, mount, { seedFeed: true });
    for (const { account, scope, slug, title, manages, roleId } of roles) {
      if (roleId) await database.pool.query(
        `INSERT INTO role_bindings (id, subject_type, subject_user_id, resource_type, resource_site_id, role_id, created_by, created_at, updated_at)
         VALUES ('fixture-manager', 'user', $1, 'site', $2, $3, $4, $5, $5)`,
        ["usr_transport-feed-" + account, "site_" + slug, roleId, owner.id, Date.now()]);
      const context = await signedOutContext(browser, publicUrl);
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(10_000);
        await page.setViewport({ width: 1440, height: 960 });
        await signInAs(page, publicUrl, account as FeedAccount);
        const who = `${roleId ?? (manages ? "editor" : "viewer")} in the `;
        for (const view of ["list", "grid"]) {
          await openPage(page, publicUrl + "/?" + new URLSearchParams({ scope, view, q: title }));
          const items = await openMenu(page, title);
          assert.ok(items.includes("Open"), who + view);
          assert.equal(items.includes("Share"), manages, who + view);
          assert.ok(!items.includes("Delete"), who + view);
          if (!manages) continue;
          await choose(page, "Share");
          await page.waitForSelector(audience);
        }
        await openPage(page, publicUrl + "/s/" + slug);
        await openReaderMore(page);
        assert.equal(await page.$(readerItem("Rename")) !== null, manages);
        const send = (path: string, method: any, body: any) => page.evaluate(async (url, method, body) => (await fetch(url, {
          method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
        })).status, publicUrl + "/api/v1/artifacts/" + slug + path, method, body);
        const policy = { action: "custom", policy: { audience: "private", comments: true } };
        assert.equal(await send("", "PATCH", { title: "Renamed by " + account }), manages ? 200 : 403);
        assert.equal(await send("/main-sharing", "PUT", policy), manages ? 200 : 403);
        assert.equal(await send("", "DELETE", {}), 403);
      } finally { await context.close(); }
    }
  });

  test("Sharing stays open when the artifact leaves the filtered list at " + (mount || "/"), { timeout: 90_000 }, async t => {
    if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires isolated artifacts");
    const { browser, publicUrl } = await startClientHarness(t, mount, { seedFeed: true });
    const page = await browser.newPage();
    page.setDefaultTimeout(10_000);
    await page.setViewport({ width: 1440, height: 960 });
    await signInAs(page, publicUrl, "owner");
    const row = '[data-artifact-id="fixture-owned-13"]';
    await openPage(page, publicUrl + "/?" + new URLSearchParams({ scope: "owned", sharing: "private", view: "list" }));
    assert.ok((await openMenu(page, "Owned 13")).includes("Share"));
    await choose(page, "Share");
    await page.waitForSelector(audience);
    await page.locator(audience).click();
    const anyone = await page.waitForFunction(() => [...document.querySelectorAll<HTMLElement>("[role=menuitemradio]")].find(item => item.textContent!.startsWith("Anyone with the link")));
    await (anyone as ElementHandle<HTMLElement>).click();
    await page.locator('.unified-share ::-p-aria([name="Change access"][role="button"])').click();
    await page.waitForSelector(row, { hidden: true });
    await page.waitForFunction(selector => document.querySelector(selector)?.textContent === "Anyone with the link", {}, audience);
    // The server compares both of these with what the dialog showed.
    const press = (name: string, role = "button") => page.locator(`.unified-share ::-p-aria([name="${name}"][role="${role}"])`).click();
    const changes: { status: number; body?: string }[] = [];
    page.on("response", response => { if (response.request().method() === "PUT") changes.push({ status: response.status(), body: response.request().postData() }); });
    await press("View", "radio");
    await press("Stop editing by link");
    await page.waitForSelector('.unified-share [role=radio][aria-label="View"][aria-checked=true]');
    await page.locator(".unified-share summary").click();
    await press("Restore default sharing");
    await page.waitForFunction(() => document.querySelector(".ds-dialog-title")?.textContent === "Restore default sharing?");
    await press("Restore default sharing");
    await page.waitForFunction(selector => !["Anyone with the link", undefined].includes(document.querySelector(selector)?.textContent), {}, audience);
    assert.deepEqual(changes.map(({ status }) => status), [200, 200]);
    assert.match(changes[0].body!, /"expectedRevision":\d/);
    assert.match(changes[1].body!, /"expectedFollow":\{/);
    await page.browserContext().overridePermissions(new URL(publicUrl).origin, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
    await page.locator(".unified-share .sharing-copy-button:not(:disabled)").click();
    await page.waitForFunction(async wanted => await navigator.clipboard.readText() === wanted, {}, publicUrl + "/s/fixture-owned-13");
    await page.locator('.unified-share ::-p-aria([name="Close"][role="button"])').click();
    await page.waitForSelector(".unified-share", { hidden: true });
    await page.waitForFunction(() => document.activeElement?.matches("h1.app-heading"));
  });
}
