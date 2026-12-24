import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { Page } from "puppeteer-core";
import { openChromium, openReaderMore, readerItem, readerMenu, revealReader } from "./chromium.mts";
import { startFixtureApi, startWeb } from "./fixtures.mts";

const lines = (page: Page) => page.$$eval(`${readerMenu} [role=menuitem]`, items => items.map(item => item.textContent));
const focused = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
const shareName = (page: Page) => page.$eval(".reader-share", button => [button.getAttribute("aria-label"), (button as HTMLElement).title, (button as HTMLElement).innerText]);
const versions = '[aria-label="Versions"] .version-list, [role=dialog] .version-list';

async function start(t: TestContext) {
  const api = await startFixtureApi(t, { readerFixture: true, liveSetup: true });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t);
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  await page.setViewport({ width: 1280, height: 800 });
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  return { api, page, async open(address: string, account?: string) {
    await browser.deleteCookie(...await browser.cookies());
    if (account) await browser.setCookie({ name: "reslope_session", value: account, domain: "127.0.0.1" });
    await page.goto(api.apiUrl + address);
    await page.waitForFunction(() => !document.getElementById("web-state"));
    await page.waitForSelector(".reader-indicator[data-placed]");
  } };
}

for (const width of [1280, 390]) {
  test(`nothing that opens over the artifact moves or reloads it at ${width}px`, async t => {
    const { page, open } = await start(t);
    await page.setViewport({ width, height: 800 });
    await open("/s/q3", "owner");
    const frame = await (await page.waitForSelector(".fs-frame"))!.contentFrame();
    await frame!.waitForSelector("h1");
    await frame!.evaluate(() => { window.previewState = "kept"; });
    const still = async (step: string) => {
      const box = await page.$eval(".fs-frame", element => { const { x, y, width, height } = element.getBoundingClientRect(); return [x, y, width, height]; });
      assert.deepEqual(box, [0, 0, width, 800], step);
      assert.equal(await frame!.evaluate(() => window.previewState), "kept", step);
    };
    await still("at rest");
    assert.equal(await page.$("#reader-tools, .reader-header"), null);
    await revealReader(page);
    await still("controls");
    await openReaderMore(page);
    await still("menu");
    await page.locator(readerItem("Versions")).click();
    await page.waitForSelector(".ver-row");
    await still("versions");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".version-list", { hidden: true });
    await page.locator('.reader-engagement [aria-label="Comments"]').click();
    await page.waitForSelector(".activity-panel");
    await still("comments");
    assert.equal(await page.$eval("#reader-tools", tools => tools.checkVisibility({ visibilityProperty: true })), false, "the comments replace the controls");
  });
}

test("Escape goes back one step at a time and returns the keyboard", async t => {
  const { page, open } = await start(t);
  await open("/s/q3", "owner");
  await page.focus(".reader-indicator");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "More");
  await page.keyboard.press("Enter");
  await page.waitForSelector(readerMenu);
  await page.keyboard.press("Escape");
  await page.waitForSelector(readerMenu, { hidden: true });
  assert.equal(await focused(page), "More");
  for (const [name, surface] of [["Versions", versions], ["Rename", ".reader-title-input"], ["Download", "dialog[open]"], ["Delete", "[role=alertdialog]"], ["View history", ".share-views"], ["Copying data", "[role=dialog] input[type=checkbox]"]]) {
    await openReaderMore(page);
    await page.locator(readerItem(name)).click();
    await page.waitForSelector(surface, { visible: true });
    await page.waitForSelector(readerMenu, { hidden: true });
    await page.keyboard.press("Escape");
    await page.waitForSelector(surface, { hidden: true });
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "More").catch(async () => assert.fail(`${name}: the keyboard is at ${await focused(page)}`));
  }
  await page.locator('.reader-engagement [aria-label="Comments"]').click();
  await page.waitForSelector(".activity-panel");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".activity-panel", { hidden: true });
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Comments");
  await page.keyboard.press("Escape");
  await page.waitForSelector("#reader-tools", { hidden: true });
  await page.waitForFunction(() => document.activeElement?.classList.contains("reader-indicator"));
});

test("each reader sees only what they may do", async t => {
  const { api, page, open } = await start(t);
  const everyone = ["Versions", "Pin", "Download"];
  for (const [account, expected, upload] of [
    ["owner", [...everyone, "Rename", "Delete", "Connections", "View history", "Copying data"], true],
    ["editor", [...everyone, "Rename", "Connections", "View history"], true],
    ["viewer", [...everyone, "Connections"], false],
    [undefined, everyone, false],
  ] as const) {
    await open("/s/q3?version=ver-prior", account);
    await openReaderMore(page);
    assert.deepEqual(await lines(page), expected, String(account));
    await page.locator(readerItem("Versions")).click();
    await page.waitForSelector(".ver-row");
    assert.deepEqual(await page.$$eval(".version-list button", buttons => buttons.map(button => button.textContent)),
      upload ? ["Restore this version", "Upload new version"] : [], String(account));
    assert.deepEqual(await shareName(page), ["Share. Who can open it: Private", "Share. Who can open it: Private", ""]);
    assert.equal(await page.$(".quick-love") !== null, account !== undefined, String(account));
  }
  await open("/v/reader-share");
  await openReaderMore(page);
  assert.deepEqual(await lines(page), ["Versions"]);
  assert.equal((await shareName(page))[0], "Share. Read-only share");

  api.changeReader({ details: undefined, management: undefined });
  await open("/s/q3", "viewer");
  await revealReader(page);
  assert.deepEqual(await shareName(page), ["Share", "Share", ""], "no level while nobody knows it");
  assert.equal(await page.$eval(".reader-share svg", icon => icon.classList.contains("lucide-share")), true);
});

test("the button says what is special about the open version and leads out of it", async t => {
  const { api, page, open } = await start(t);
  const word = () => page.evaluate(() => document.querySelector(".reader-word")?.textContent);
  const state = async () => { await revealReader(page); return page.$eval(".reader-state", element => element.textContent); };
  await open("/s/q3", "owner");
  assert.equal(await word(), undefined);
  await open("/s/q3?version=ver-prior", "owner");
  await page.waitForSelector(".reader-word");
  assert.equal(await word(), "Older version");
  assert.equal(await page.$eval(".reader-indicator", button => button.getAttribute("aria-label")), "Older version. Show artifact actions");
  assert.equal(await state(), "Older versionOpen version 3");
  await page.locator(".reader-way-out").click();
  await page.waitForSelector(".reader-state", { hidden: true });
  assert.equal(new URL(page.url()).search, "");
  const active = { lifecycle: { state: "active" }, official: null, recommended: null, selected: { versionId: "ver-current", role: "latest" } };
  api.changeReader({ status: { ...active, draft: true } });
  await open("/s/q3", "owner");
  assert.equal(await word(), "Draft");
  assert.equal(await state(), "Draft");
  api.changeReader({ status: { ...active, lifecycle: { state: "superseded", replacement: { slug: "q4", title: "Winter plans", url: "/s/q4" } } } });
  await open("/s/q3", "owner");
  assert.equal(await word(), "Retired");
  assert.equal(await state(), "RetiredOpen Winter plans");
});

test("a version opens from the list and an older one can be restored", async t => {
  const { page, open } = await start(t);
  await open("/s/q3", "owner");
  await openReaderMore(page);
  await page.locator(readerItem("Versions")).click();
  await page.waitForSelector(".ver-row");
  assert.equal(await page.$('.version-list ::-p-text(Restore this version)'), null);
  await page.locator(".ver-row:nth-child(2)").click();
  await page.waitForSelector(".version-list ::-p-text(This adds version 4. The other versions stay.)");
  assert.equal(new URL(page.url()).search, "?version=ver-prior");
  // The list leaves the way back to the current version in view.
  await page.waitForFunction(() => document.querySelector(".version-list")!.closest(".ds-popover")!.getBoundingClientRect().bottom <=
    document.querySelector(".reader-state")!.getBoundingClientRect().top);
  let restored: unknown;
  await page.setRequestInterception(true);
  page.on("request", request => {
    if (!request.url().endsWith("/rollback")) return void request.continue();
    restored = JSON.parse(request.postData()!);
    void request.respond({ contentType: "application/json", body: "{}" });
  });
  await page.locator(".version-list ::-p-text(Restore this version)").click();
  await page.waitForSelector(".reader-note ::-p-text(Version 2 is back as version 4)");
  assert.deepEqual(restored, { versionId: "ver-prior" });
  assert.equal(new URL(page.url()).search, "");
});

test("the menu opens right after a version was chosen on a phone", async t => {
  const { page, open } = await start(t);
  await open("/s/q3?version=ver-prior", "owner");
  for (const [width, row] of [[390, 1], [1280, 2], [390, 1], [1280, 2]]) {
    await page.setViewport({ width, height: 800 });
    await openReaderMore(page);
    await page.locator(readerItem("Versions")).click();
    await page.locator(`.ver-row:nth-child(${row})`).click();
    if (width === 1280) await page.keyboard.press("Escape");
    await page.waitForSelector(".version-list", { hidden: true });
  }
});

test("old addresses open the plain reader and keep the share link", async t => {
  const { page, open } = await start(t);
  for (const address of ["/s/q3?panel=data", "/s/q3?presentation=1", "/v/reader-share?presentation=1"]) {
    await open(address, "owner");
    assert.equal(await page.$("#reader-tools, .reader-data-panel"), null, address);
    const source = new URL(await page.$eval(".fs-frame", frame => (frame as HTMLElement).dataset.previewSrc!), page.url());
    assert.equal(source.searchParams.get("__artifact_share"), address.startsWith("/v/") ? "reader-share" : null);
  }
});
