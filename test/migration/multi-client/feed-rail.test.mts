import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { chooseFilter, mountPath, openPage, openPlace, settleWelcome, startClientHarness } from "./fixture.mts";

const mounts = process.env.RESLOPE_MULTI_CLIENT_URL ? [mountPath(process.env.RESLOPE_MULTI_CLIENT_URL)] : ["", "/migration"];

for (const mount of mounts) {
  test("Feed filter rail, taxonomy and folder navigation at " + (mount || "/"), { timeout: 90_000 }, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount, { seedFeed: true });
    const page = await browser.newPage();
    page.setDefaultTimeout(7000);
    await page.setViewport({ width: 1440, height: 960 });
    await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
    await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click("button[name=account][value=owner]")]);
    await settleWelcome(page);
    const pins = await page.evaluate(async base => (await (await fetch(base + "/api/v1/feed?scope=pinned")).json()).sites.map((site: any) => site.slug), publicUrl);
    assert.ok(pins.length > 0);
    // Each pin has a row of its own. The list of all pins stays at its address.
    assert.deepEqual(await page.$$eval("[data-pinned-artifact]", rows => rows.map(row => (row as HTMLElement).dataset.pinnedArtifact)), pins);
    await openPage(page, publicUrl + "/?scope=pinned");
    await page.waitForSelector("#feed-scope-pinned[aria-current=true]");
    const listed = () => page.$$eval("[data-artifact-id]", items => items.map(item => (item as HTMLElement).dataset.artifactId));
    assert.deepEqual(await listed(), pins);
    const toggle = ".app-toggle button[aria-controls=feed-filters][aria-label='Toggle sidebar']";
    await page.waitForSelector(toggle, { visible: true });
    await page.click(toggle);
    await page.waitForSelector(".app-shell[data-rail=closed]");
    await page.reload();
    await page.waitForSelector(".app-shell[data-rail=closed]");
    await page.click(toggle);
    await page.waitForSelector(".app-shell:not([data-rail=closed])");
    await chooseFilter(page, "project:alpha", true);
    await page.waitForFunction(() => new URL(location.href).searchParams.get("tag") === "project:alpha");
    // Kept in the sidebar, the filter has a row that is the current one.
    await page.locator('.app-head [aria-label="Pin to sidebar"]').click();
    await page.waitForSelector("#feed-pins [data-filter][title='project:alpha'][aria-current=true]");
    await page.locator('.app-head [aria-label="Unpin from sidebar"]').click();
    await page.waitForSelector("#feed-pins [data-filter]", { hidden: true });
    await page.keyboard.press("/");
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Search artifacts");
    await page.keyboard.type("zzzz-no-such-title");
    await page.waitForFunction(() => (document.querySelector("[data-result-count]") as HTMLElement)?.dataset.resultCount === "0");
    await page.waitForSelector(".ds-empty h2");
    assert.match(await page.$eval(".ds-empty", el => el.textContent), /Nothing found.*zzzz-no-such-title/);
    await page.locator('main button[aria-label="Clear filters"]').click();
    await page.waitForFunction(() => !new URL(location.href).searchParams.has("q"));
    assert.equal(new URL(page.url()).searchParams.get("tag"), null, "Clear filters clears the tag too");
    await openPage(page, publicUrl + "/?scope=pinned");
    const card = `[data-artifact-id="${pins[0]}"]`;
    await page.locator(card + " .ds-card-actions button").click();
    await page.locator('[role=menu][data-open] ::-p-aria([name="Unpin"][role="menuitem"])').click();
    await page.waitForSelector(card, { hidden: true });
    assert.deepEqual(await listed(), pins.slice(1));
    await openPlace(page, "owned");
    await page.waitForSelector('[data-feed-scope="owned"]');
    assert.equal(new URL(page.url()).searchParams.get("scope"), "owned");
    const folderName = "Release review " + randomUUID().slice(0, 8);
    const add = "main button[aria-label='New collection']";
    const input = "[role=alertdialog] input, [role=dialog] input";
    await page.click("#feed-collections");
    await page.locator(add).click();
    await page.waitForSelector(input);
    await page.type(input, folderName);
    await page.keyboard.press("Escape");
    await page.waitForSelector(input, { hidden: true });
    await page.click(add);
    await page.type(input, folderName);
    await page.keyboard.press("Enter");
    await page.waitForFunction(name => document.querySelector(".app-heading")?.textContent.includes(name), {}, folderName);
    const folderId = new URL(page.url()).searchParams.get("folder");
    assert.ok(folderId);
    const persisted = await page.evaluate(async url => (await (await fetch(url)).json()).folders, publicUrl + "/api/v1/me/folders");
    assert.equal(persisted.find((folder: any) => folder.id === folderId)?.name, folderName);
    await page.reload();
    await page.waitForSelector("#feed-collections[aria-current=true]");
    assert.match(await page.$eval(".app-heading", title => title.textContent), new RegExp(folderName));
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await page.waitForSelector("aside#feed-filters", { hidden: true });
    await page.tap(toggle);
    await page.waitForSelector(toggle + "[aria-expanded=true]");
    await page.waitForSelector("aside#feed-filters:not([inert])", { visible: true });
    await page.waitForFunction(() => document.querySelector("aside#feed-filters")?.getBoundingClientRect().left === 0); // it slides in
    await page.tap("#feed-scope-feed");
    await page.waitForSelector(toggle + "[aria-expanded=false]");
    await page.waitForSelector("aside#feed-filters", { hidden: true });
    await page.waitForFunction(() => !new URL(location.href).searchParams.has("folder"));
    assert.equal(new URL(page.url()).pathname.replace(/\/$/, ""), mount);

    // In a narrow window the search is above its results. Enter brings the keyboard to them.
    await page.setViewport({ width: 700, height: 900 });
    await page.reload();
    await page.waitForSelector("[data-artifact-id]");
    const { slug, title } = await page.evaluate(async base => (await (await fetch(base + "/api/v1/feed?scope=owned")).json()).sites[0], publicUrl);
    await page.keyboard.press("/");
    await page.waitForFunction(() => document.activeElement?.matches(".app-search input"));
    await page.keyboard.type(title);
    await page.keyboard.press("Enter");
    await page.waitForSelector("aside#feed-filters", { hidden: true });
    await page.waitForFunction(title => new URL(location.href).searchParams.get("q") === title && document.querySelector(".app-heading")!.textContent!.includes(title), {}, title);
    assert.ok((await listed()).includes(slug));
    await page.keyboard.press("Tab");
    assert.ok(await page.evaluate(() => Boolean(document.activeElement?.closest("[data-artifact-id]"))), "the keyboard is at the results");
    t.diagnostic("Created folder " + folderId + " at " + (mount || "/") + ".");
  });
}
