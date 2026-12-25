import assert from "node:assert/strict";
import test from "node:test";
import { openPage, settleWelcome, startClientHarness } from "./fixture.mts";

for (const mount of ["", "/migration"]) {
  test("Signed-out landing and public discovery at " + (mount || "/"), { timeout: 90_000 }, async t => {
    const { browser, database, publicUrl } = await startClientHarness(t, mount, { seedFeed: true, operatorFixture: true, guestSignIn: true });
    assert.ok(database, "Run this seeded test with RESLOPE_MULTI_CLIENT_URL unset");
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    await page.setViewport({ width: 1280, height: 900 });
    const home = publicUrl + "/?scope=owned";
    await openPage(page, home);
    const teamSignIn = 'main a[data-sign-in="team"]';
    await page.waitForSelector(teamSignIn, { visible: true });
    assert.equal(await page.$('button[aria-controls="feed-filters"]'), null);
    assert.equal(await page.$eval("main h2", el => el.innerText), "Or set up your agent first");
    assert.equal(await page.$eval('main a[href$="/for-agents#cli"]', el => el.href), publicUrl + "/for-agents#cli");
    assert.ok((await page.$eval("main code", el => el.innerText)).includes(publicUrl));
    const login = await page.$eval(teamSignIn, el => el.href);
    assert.equal(new URL(login).searchParams.get("return_to"), mount + "/?scope=owned");
    const guest = await page.$eval('main a[data-sign-in="guest"]', el => el.href);
    assert.equal(new URL(guest).searchParams.get("guest"), "1");
    await openPage(page, publicUrl + "/?scope=recent");
    await page.waitForSelector('[data-feed-scope="recent"]');

    const listing = publicUrl + "/?scope=public";
    const search = 'input[aria-label="Search site titles"]';
    const sort = 'select[name="sort"]';
    const results = 'main [data-result-count]';
    const clearSearch = 'main ::-p-aria([name="Clear filters"][role="button"])';
    const publicRelease = 'main a[aria-label="Open Public release"]';
    await openPage(page, listing);
    await page.waitForSelector(publicRelease, { visible: true });
    assert.deepEqual(await page.$$eval(".lib-card .ds-card-title", els => els.map(el => el.textContent)), ["Public release"]);
    assert.equal(await page.$('main ::-p-aria([name="Upload"][role="button"])'), null);
    await page.type(search, "missing title");
    await page.waitForSelector(clearSearch, { visible: true });
    assert.equal(new URL(page.url()).searchParams.get("q"), "missing title");
    assert.equal(await page.$eval("main h3", el => el.innerText), "No site matches “missing title”");
    await page.locator(clearSearch).click();
    await page.waitForSelector(publicRelease, { visible: true });
    await page.locator(".lib-display").click();
    await page.waitForSelector(sort, { visible: true });
    await page.select(sort, "title");
    await page.waitForFunction(() => new URLSearchParams(location.search).get("sort") === "title");
    await page.keyboard.press("Escape");
    await page.waitForSelector(sort, { hidden: true });
    await page.locator(publicRelease).click();
    await page.waitForSelector("[data-artifact-version]");
    await page.goBack();
    await page.waitForSelector(publicRelease, { visible: true });
    assert.equal(new URL(page.url()).searchParams.get("sort"), "title");
    assert.equal(await page.$eval(search, el => el.value), "");

    const promoted = await database.pool.query(
      "UPDATE sites SET visibility='public' WHERE slug = ANY($1::text[]) RETURNING slug",
      [Array.from({ length: 12 }, (_, i) => "fixture-owned-" + String(i).padStart(2, "0"))],
    );
    assert.equal(promoted.rowCount, 12);
    await openPage(page, listing + "&sort=title");
    const currentPage = 'nav[aria-label="Pagination"] [aria-current="page"]';
    const next = 'nav[aria-label="Pagination"] ::-p-aria([name="Next"][role="button"])';
    await page.waitForSelector(currentPage, { visible: true });
    assert.equal(await page.$eval(currentPage, el => (el as HTMLElement).innerText), "Page 1 of 2");
    await page.locator(next).click();
    await page.waitForFunction(selector => (document.querySelector(selector) as HTMLElement)?.innerText === "Page 2 of 2", {}, currentPage);
    assert.equal(new URL(page.url()).searchParams.get("page"), "1");
    assert.equal(await page.$eval(next, el => (el as HTMLButtonElement).disabled), true);
    await page.type(search, "Owned 01");
    await page.waitForFunction(selector => (document.querySelector(selector) as HTMLElement)?.dataset.resultCount === "1", {}, results);
    assert.equal(new URL(page.url()).searchParams.has("page"), false);

    await openPage(page, home);
    await Promise.all([page.waitForNavigation(), page.locator(teamSignIn).click()]);
    await Promise.all([page.waitForNavigation(), page.click("button[name=account][value=owner]")]);
    await settleWelcome(page);
    await page.waitForSelector('[data-feed-scope="owned"]', { visible: true });
    await openPage(page, listing + "&sort=title");
    await page.locator('::-p-aria([name="Fixture Owner"][role="button"])').click();
    await page.waitForSelector('[role="menu"] a[href$="/admin"]', { visible: true });
    await page.keyboard.press("Escape");
    assert.equal(await page.$(teamSignIn), null);
    assert.equal(await page.$eval(results, el => (el as HTMLElement).dataset.resultCount), "13");
    await page.type(search, "Owned 13");
    await page.waitForSelector(clearSearch, { visible: true });
    assert.equal(await page.$(".lib-card"), null);
  });
}
