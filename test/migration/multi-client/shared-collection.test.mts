import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { openPage, settleWelcome, signedOutContext, signInAs, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";

const button = (name: string) => `::-p-aria([name="${name}"][role="button"])`;

async function send(page: Page, url: any, body?: any, method = body ? "POST" : "GET") {
  return page.evaluate(async (url: any, method: any, body: any) => {
    const response = await fetch(url, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
    if (!response.ok) throw Error(`${method} ${url}: ${response.status}`);
    return response.json();
  }, url, method, body);
}

for (const mount of ["", "/migration"]) {
  test(`A shared collection keeps its folder and search at ${mount || "/"}`, { timeout: 90_000 }, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount);
    const owner = await browser.newPage();
    const reading = await signedOutContext(browser, publicUrl);
    const reader = await reading.newPage();
    for (const page of [owner, reader]) page.setDefaultTimeout(8000);
    const shows = (page: Page, titles: any) => page.waitForFunction((wanted: any) =>
      JSON.stringify([...document.querySelectorAll(".lib-collection .ds-card-title")].map(title => title.textContent).sort()) === wanted,
    {}, JSON.stringify([...titles].sort()));

    // The router asks the server before it changes the address, so the address can follow the list.
    const filters = (page: Page, folder: any, q: any) => page.waitForFunction((...wanted) =>
      ["folder", "q"].every((name, at) => new URLSearchParams(location.search).get(name) === wanted[at]), {}, folder, q);

    await signInAs(owner, publicUrl, "owner");
    const { folder } = await send(owner, publicUrl + "/api/v1/me/folders", { name: "Research" });
    const publish = (title: string, html = `<h1>${title}</h1>`) => send(owner, publicUrl + "/api/v1/publications", { title, visibility: "private", html });
    for (const title of ["Field report", "Field map"]) {
      const { slug } = await publish(title);
      await send(owner, publicUrl + "/api/v1/me/folders/assignments", { slug, folderId: folder.id }, "PUT");
    }
    await publish("Budget report");
    const scopes = publicUrl + "/api/v1/me/sharing/scopes";
    const everything = { folderId: null, enabled: true, policy: { audience: "login", comments: false } };
    const { confirmation } = await send(owner, scopes, everything);
    await send(owner, scopes, { ...everything, confirmation });
    const collection = publicUrl + (await send(owner, scopes)).url;

    const address = collection + "?" + new URLSearchParams({ folder: folder.id, q: "report" });
    const anonymous = await openPage(reader, address);
    assert.doesNotMatch(await anonymous.text(), /Field report|Research/);
    await reader.waitForFunction(() => document.querySelector("main h1")?.textContent === "Sign in to view");
    assert.doesNotMatch(await reader.$eval("body", body => body.innerText), /Field report|Research/);
    await reader.locator('main ::-p-aria([name="Sign in"][role="button"])').click();
    const account = await reader.waitForSelector("button[name=account][value=collaborator]");
    await Promise.all([reader.waitForNavigation({ waitUntil: "domcontentloaded" }), account!.click()]);
    await settleWelcome(reader);
    assert.equal(reader.url(), address);
    await shows(reader, ["Field report"]);
    assert.match(await reader.$eval(".lib-collection [role=tab][aria-selected=true]", tab => tab.textContent), /Research/);
    assert.equal(await reader.$eval("input[type=search]", input => input.value), "report");

    // Every page answer is late, and the first one is the latest.
    let asked = 0;
    const late = async (request: any) => {
      if (request.resourceType() === "fetch" && new URL(request.url()).pathname.includes("/c/")) await sleep(asked++ ? 150 : 900);
      await request.continue().catch(() => {});
    };
    const searchText = () => reader.$eval("input[type=search]", input => input.value);
    const everywhere = '::-p-aria([role="tab"]) ::-p-text(All)';
    await reader.setRequestInterception(true);
    reader.on("request", late);
    await (await reader.$("input[type=search]"))!.click({ count: 3 });
    await reader.keyboard.type("budget", { delay: 40 });
    assert.equal(await searchText(), "budget");
    await filters(reader, folder.id, "budget");
    await sleep(1000);
    assert.equal(await searchText(), "budget", "A late answer leaves newer text alone");
    await filters(reader, folder.id, "budget");
    await reader.locator(everywhere).click();
    await filters(reader, null, "budget");
    await reader.goBack();
    await filters(reader, folder.id, "budget");
    await shows(reader, []);
    await reader.locator(everywhere).click();
    await reader.focus("input[type=search]");
    await reader.keyboard.press("End");
    await reader.keyboard.type(" rep", { delay: 40 });
    await filters(reader, null, "budget rep");
    await shows(reader, ["Budget report"]);
    assert.equal(await searchText(), "budget rep");
    reader.off("request", late);
    await reader.setRequestInterception(false);
    await openPage(reader, address);
    await shows(reader, ["Field report"]);

    await reader.locator(everywhere).click();
    await shows(reader, ["Field report", "Budget report"]);
    await filters(reader, null, "report");
    await reader.goBack();
    await shows(reader, ["Field report"]);
    await filters(reader, folder.id, "report");

    const desktop = reader.viewport();
    for (const width of [390, 320]) {
      await reader.setViewport({ width, height: 700 });
      const [page, ...controls] = await reader.evaluate(() => [document.documentElement.scrollWidth,
        ...["input[type=search]", ".app-account .avatar"].map(control => document.querySelector(control)!.getBoundingClientRect().toJSON())]);
      assert.ok(page <= width, `The page is ${page} px wide on a ${width} px screen`);
      for (const { left, right, width: size } of controls) assert.ok(size > 20 && left >= 0 && right <= width, "Search and account are on screen");
    }
    await reader.setViewport(desktop);

    await reader.setRequestInterception(true);
    const fail = (request: any) => new URL(request.url()).pathname.includes("/api/v1/collections/") ? request.respond({ status: 503, body: "{}" }) : request.continue();
    reader.on("request", fail);
    await reader.reload();
    const again = await reader.waitForSelector(".ds-banner:has([role=alert]) " + button("Try again"));
    reader.off("request", fail);
    await reader.setRequestInterception(false);
    await again!.click();
    await shows(reader, ["Field report"]);

    await send(owner, publicUrl + "/api/v1/me/folders/" + folder.id, undefined, "DELETE");
    await reader.reload();
    await shows(reader, ["Field report", "Budget report"]);
    await filters(reader, null, "report");

    const links = await publish("Reading list", `<a href="${collection}" target="_blank" style="display:block;margin-top:240px">All reports</a>`);
    await openPage(owner, publicUrl + "/s/" + links.slug + "?presentation=1");
    const frame = await (await owner.waitForSelector("iframe.fs-frame"))!.contentFrame();
    await (await frame!.waitForSelector("a", { visible: true }))!.click();
    await owner.waitForFunction(() => document.querySelector("[role=alertdialog] h2")?.textContent === "Open this collection?");
    const opened = browser.waitForTarget(target => target.url() === collection);
    await owner.locator("[role=alertdialog] " + button("Open in a new tab")).click();
    const tab = await (await opened).page();
    await shows(tab!, ["Field report", "Field map", "Budget report", "Reading list"]);
    assert.deepEqual(await tab!.evaluate(() => [window.origin, window.opener]), [new URL(publicUrl).origin, null]);
    assert.equal(await frame!.evaluate(() => window.origin), "null");
    await reading.close();

    const publicShare = { ...everything, policy: { audience: "anyone", comments: false } };
    const approval = await send(owner, scopes, publicShare);
    await send(owner, scopes, { ...publicShare, confirmation: approval.confirmation });
    const guest = await signedOutContext(browser, publicUrl);
    const page = await guest.newPage();
    await openPage(page, publicUrl + (await send(owner, scopes)).url);
    const display = async (name: string) => {
      await page.locator(button("Display")).click();
      await page.locator(`::-p-aria([name="${name}"][role="menuitemradio"])`).click();
      await page.waitForSelector('[role="menu"]', { hidden: true });
    };
    await display("Table");
    await page.reload();
    await page.waitForSelector(".lib-table .ds-card-title");
    assert.equal(await page.$eval(".lib-columns", columns => columns.textContent), "NameUpdated");
    await page.setViewport({ width: 390, height: 700 });
    await display("Large grid");
    const columns = () => page.$eval(".lib-grid", grid => getComputedStyle(grid).gridTemplateColumns.split(" ").length);
    assert.equal(await columns(), 1);
    await display("Small grid");
    assert.equal(await columns(), 2);
    await guest.close();
  });
}
