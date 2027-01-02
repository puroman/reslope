import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { HTTPRequest, Page } from "puppeteer-core";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { frameOf, openChromium, openReader, openReaderMore, readerItem, readerMenu, revealReader } from "./chromium.mts";
import { startFixtureApi, startWeb } from "./fixtures.mts";

const lines = (page: Page) => page.$$eval(`${readerMenu} [role=menuitem]`, items => items.map(item => item.textContent));
const focused = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
/** The keyboard is at the button that the reader's controls are folded into. */
const atButton = (page: Page, name: string) => page.waitForFunction(() => document.activeElement?.matches(".reader-indicator"))
  .catch(async () => assert.fail(`${name}: the keyboard is at ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 200))}`));
const shareName = (page: Page) => page.$eval(".reader-share", button => [button.getAttribute("aria-label"), (button as HTMLElement).title, (button as HTMLElement).innerText]);
const versions = '[aria-label="Versions"] .version-list, [role=dialog] .version-list';

async function start(t: TestContext, { bar = false } = {}) {
  const api = await startFixtureApi(t, { readerFixture: true, liveSetup: true });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t, { bar });
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  await page.setViewport({ width: 1280, height: 800 });
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  return { api, page, async open(address: string, account?: string) {
    await browser.deleteCookie(...await browser.cookies());
    if (account) await browser.setCookie({ name: "reslope_session", value: account, domain: "127.0.0.1" });
    await page.goto(api.apiUrl + address);
    await page.waitForFunction(() => !document.getElementById("web-state"));
    await page.waitForSelector(bar ? ".reader-bar" : ".reader-indicator[data-placed]");
  } };
}

for (const width of [1280, 390]) test(`an artifact opens below a bar, and has the whole screen on demand, at ${width}px`, async t => {
  const { page, open } = await start(t, { bar: true });
  await page.setViewport({ width, height: 800 });
  await open("/s/q3", "owner");
  const frame = await frameOf(await page.waitForSelector(".fs-frame"));
  await frame.evaluate(() => { (window as any).kept = true; });
  const top = () => page.$eval(".fs-frame", node => node.getBoundingClientRect().top), bar = await page.$eval(".reader-bar", node => node.getBoundingClientRect().bottom);
  const button = (name: string) => page.locator(`button[aria-label="${name}"]`);
  assert.ok(bar > 40 && bar < 70, `${bar}`);
  assert.equal(await top(), bar);
  assert.equal(await page.$(".reader-indicator"), null);
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => {
    const link = document.activeElement!, { x, y, width, height } = link.getBoundingClientRect();
    return link.matches(".skip-link") && document.elementFromPoint(x + width / 2, y + height / 2) === link;
  }), true, "the skip link shows above the bar");
  await button("Full screen").click();
  await page.waitForSelector(".reader-indicator[data-placed]");
  assert.deepEqual([await top(), await page.$(".reader-bar")], [0, null]);
  await revealReader(page);
  await button("Exit full screen").click();
  await page.waitForSelector(".reader-bar");
  assert.equal(await top(), bar);
  assert.equal(await frame.evaluate(() => (window as any).kept), true, "the artifact stays as it was");
  // The next one starts below the bar again.
  await button("Full screen").click();
  await page.waitForSelector(".reader-indicator[data-placed]");
  await page.reload();
  await page.waitForSelector(".reader-bar");
});

/** Opens an artifact, holds its first script back and presses a button of the bar. `repeated` counts the presses that the page then makes by itself. */
async function pressEarly(t: TestContext, name: string, times = 1) {
  const { api, page } = await start(t, { bar: true });
  await page.browserContext().setCookie({ name: "reslope_session", value: "owner", domain: "127.0.0.1" });
  await page.evaluateOnNewDocument(() => {
    (window as any).repeated = 0;
    document.addEventListener("click", event => { if (!event.isTrusted) (window as any).repeated++; }, true);
  });
  await page.setRequestInterception(true);
  let held: HTTPRequest | undefined;
  page.on("request", request => { if (!held && request.resourceType() === "script" && request.frame() === page.mainFrame()) held = request; else void request.continue(); });
  const loaded = page.goto(api.apiUrl + "/s/q3").catch(() => null), button = await page.waitForSelector(`.reader-bar button[aria-label^="${name}"]`, { visible: true });
  const { x, y, width, height } = (await button!.boundingBox())!;
  for (let press = 0; press < times; press++) await page.mouse.click(x + width / 2, y + height / 2);
  assert.ok(held, "the script has not come yet");
  return { api, page, repeated: () => page.evaluate(() => (window as any).repeated as number), async arrive() { await held!.continue(); await loaded; } };
}

for (const [name, opens] of [["Share", ".unified-share[role=dialog]"], ["More", readerMenu], ["Full screen", ".reader-indicator[data-placed]"]]) test(`a press on ${name} counts before the page's script is there`, async t => {
  const { page, arrive } = await pressEarly(t, name);
  assert.equal(await page.$(opens), null);
  await arrive();
  await page.waitForSelector(opens, { visible: true });
});

test("two quick presses before the page's script is there act once", async t => {
  // A second one would close the menu again.
  const { page, arrive, repeated } = await pressEarly(t, "More", 2);
  await arrive();
  await page.waitForSelector(readerMenu, { visible: true });
  await page.waitForNetworkIdle();
  assert.equal(await repeated(), 1);
  assert.ok(await page.$(readerMenu), "the menu stays open");
});

test("a press before the page's script is there does not reach another page", async t => {
  const { api, page, repeated } = await pressEarly(t, "Share");
  await page.goto(api.apiUrl + "/s/public-a");
  await page.waitForFunction(() => location.pathname === "/s/public-a" && !document.getElementById("web-state"));
  // The page answers a press, so an earlier one would have done its work by now.
  await page.locator('.reader-bar button[aria-label="More"]').click();
  await page.waitForSelector(readerMenu, { visible: true });
  assert.deepEqual([await repeated(), await page.$("[role=dialog]")], [0, null]);
});

test("the sidebar opens over an artifact, for who has a library", async t => {
  const { api, page, open } = await start(t, { bar: true }), button = "[aria-controls=feed-filters]", side = ".reader-sidebar";
  await open("/s/q3", "owner");
  const box = () => page.$eval(".fs-frame", node => { const { x, y, width, height } = node.getBoundingClientRect(); return [x, y, width, height]; }), before = await box();
  const lists = () => api.requests.filter(({ path }) => path.startsWith("/api/v1/feed")).length;
  assert.deepEqual([await page.$(side), lists()], [null, 0], "nothing is asked for before it opens");
  await page.click(button);
  await page.waitForSelector(`${side}:not([inert]) a`);
  assert.deepEqual(await box(), before, "the artifact keeps its place");
  assert.equal(await page.$eval(side, node => node.getBoundingClientRect().top), before[1]);
  await page.keyboard.press("Escape");
  await page.waitForSelector(`${side}[inert]`);
  assert.equal(await page.$eval(button, node => node === document.activeElement), true);
  await page.keyboard.press("/");
  await page.waitForFunction(() => document.activeElement?.matches(".reader-sidebar input"));
  await page.mouse.click(900, 500);
  await page.waitForSelector(`${side}[inert]`);
  await page.setViewport({ width: 390, height: 800 });
  assert.equal(await page.$eval(button, node => node.getClientRects().length), 0, "a phone has Back");
  await page.setViewport({ width: 1280, height: 800 });
  await open("/s/q3");
  assert.equal(await page.$(button), null, "a guest has no library here");
});

for (const width of [1280, 390]) {
  test(`nothing that opens over the artifact moves or reloads it at ${width}px`, async t => {
    const { page, open } = await start(t);
    await page.setViewport({ width, height: 800 });
    await open("/s/q3", "owner");
    const frame = await frameOf(await page.waitForSelector(".fs-frame"));
    await frame.waitForSelector("h1");
    await frame.evaluate(() => { window.previewState = "kept"; });
    const still = async (step: string) => {
      const box = await page.$eval(".fs-frame", element => { const { x, y, width, height } = element.getBoundingClientRect(); return [x, y, width, height]; });
      assert.deepEqual(box, [0, 0, width, 800], step);
      assert.equal(await frame.evaluate(() => window.previewState), "kept", step);
    };
    await still("at rest");
    assert.equal(await page.$(`${openReader}, .reader-header`), null);
    await revealReader(page);
    await still("controls");
    await openReaderMore(page);
    await still("menu");
    await page.locator(readerItem("Versions")).click();
    await page.waitForSelector(".ver-row");
    await still("versions");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".version-list", { hidden: true });
    await revealReader(page);
    await page.locator('.reader-engagement [aria-label="Comments"]').click();
    await page.waitForSelector(".activity-panel");
    await still("comments");
    await page.waitForSelector(openReader, { hidden: true });
  });
}

test("Escape goes back one step at a time and returns the keyboard", async t => {
  const { page, open } = await start(t);
  await open("/s/q3", "owner");
  await page.focus(".reader-indicator");
  await page.keyboard.press("Enter");
  await page.waitForSelector(openReader, { visible: true });
  assert.equal(await focused(page), "Hide artifact actions", "the button that changed its shape keeps the keyboard");
  await page.keyboard.press("Tab");
  assert.equal(await focused(page), "More");
  await page.keyboard.press("Enter");
  await page.waitForSelector(readerMenu);
  await page.keyboard.press("Escape");
  await page.waitForSelector(readerMenu, { hidden: true });
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "More");
  for (const [name, surface] of [["Versions", versions], ["Rename", ".reader-title-input"], ["Download", "dialog[open]"], ["Delete", "[role=alertdialog]"]]) {
    await openReaderMore(page);
    await page.locator(readerItem(name)).click();
    await page.waitForSelector(surface, { visible: true });
    await page.waitForSelector(readerMenu, { hidden: true });
    await page.keyboard.press("Escape");
    await page.waitForSelector(surface, { hidden: true });
    await atButton(page, name);
  }
  await revealReader(page);
  await page.locator('.reader-engagement [aria-label="Comments"]').click();
  await page.waitForSelector(".activity-panel");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".activity-panel", { hidden: true });
  await atButton(page, "Comments");
  await page.keyboard.press("Enter");
  await page.waitForSelector(openReader, { visible: true });
  await page.keyboard.press("Tab");
  await page.keyboard.press("Escape");
  await page.waitForSelector(openReader, { hidden: true });
  await atButton(page, "the row");
});

test("each reader sees only what they may do", async t => {
  const { api, page, open } = await start(t);
  const everyone = ["Versions", "Pin", "Download"], signedIn = ["Versions", "Pin", "Create shortcut", "Download"];
  for (const [account, expected, upload] of [
    ["owner", [...signedIn, "Rename", "Delete", "Connections"], true],
    ["editor", [...signedIn, "Rename"], true],
    ["commenter", signedIn, false],
    ["viewer", signedIn, false],
    [undefined, everyone, false],
  ] as const) {
    await open("/s/q3?version=ver-prior", account);
    await openReaderMore(page);
    assert.deepEqual(await lines(page), expected, String(account));
    await page.locator(readerItem("Versions")).click();
    await page.waitForSelector(".ver-row");
    assert.deepEqual(await page.$$eval(".version-list button", buttons => buttons.map(button => button.textContent)),
      upload ? ["Restore version 2", "Upload new version"] : [], String(account));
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

// A new line here is a new part of every artifact's menu. Ask the five questions in CONTRIBUTING.md before changing a list.
// The desktop app's menu has its own list in test/migration/desktop/reader-panel.test.mts.
test("the menu has exactly the lines that the artifact's capabilities and the entrance allow", async t => {
  const { api, page, open } = await start(t);
  const every = ["db", "user", "permissions", "comments", "downloads", "alerts", "artifact", "self", "connectors"];
  const plain = ["Versions", "Pin", "Create shortcut", "Download"], data = ["Versions", "Pin", "My data", "Create shortcut", "Download"];
  for (const [name, change, expected, address = "/s/q3", account = "viewer"] of [
    ["none", { uses: [] }, plain],
    ["db", { uses: ["db"] }, data],
    ["db and user", { uses: ["db", "user"] }, data],
    ["alerts", { uses: ["alerts"] }, ["Versions", "Pin", "App alerts", "Create shortcut", "Download"]],
    ["connectors without the right to set them up", { uses: ["connectors"] }, plain],
    ["connectors to set up", { uses: ["connectors"], liveSetup: true }, [...plain, "Connections"]],
    ["everything", { uses: every, liveSetup: true }, ["Versions", "Pin", "App alerts", "My data", "Create shortcut", "Download", "Connections"]],
    ["everything, signed out", { uses: every }, ["Versions", "Pin", "Download"], "/s/q3", null],
    ["everything, for the owner", { uses: every, liveSetup: true }, ["Versions", "Pin", "App alerts", "My data", "Create shortcut", "Download", "Rename", "Delete", "Connections"], "/s/q3", "owner"],
    ["everything, through a share link", { uses: every, liveSetup: true }, ["Versions"], "/v/reader-share"],
  ] as [string, Record<string, unknown>, string[], string?, (string | null)?][]) {
    api.changeReader(change);
    await open(address, account ?? undefined);
    await openReaderMore(page);
    assert.deepEqual(await lines(page), expected, name);
  }
  await page.setViewport({ width: 390, height: 844 });
  api.changeReader({ uses: every });
  await open("/s/q3", "viewer");
  await openReaderMore(page);
  assert.deepEqual(await lines(page), ["Versions", "Pin", "App alerts", "My data", "Create shortcut", "Download"], "on a phone");
});

// Until `appIsOut` in open-in-app.tsx is on. Then "Open in the app" also stands after "Pin" for everybody who is signed in.
test("the menu hands an open artifact to the desktop app, and only where that app can be", { skip: "The desktop app is not out" }, async t => {
  const { api, page, open } = await start(t);
  const link = () => page.$eval(`${readerMenu} a[role=menuitem]`, item => (item as HTMLAnchorElement).href);
  await open("/s/q3?version=ver-prior&tab=2", "owner");
  await openReaderMore(page);
  const given = new URL(await link()), target = new URL(given.searchParams.get("url")!);
  assert.equal(given.protocol + given.pathname, "dev.reslope.desktop:/open");
  assert.equal(target.origin + target.pathname, api.apiUrl + "/s/q3");
  assert.equal(target.searchParams.get("version"), "ver-prior");
  assert.equal(target.searchParams.has("tab"), false);
  assert.ok(given.searchParams.get("account"));

  await page.setUserAgent({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1" });
  await page.setViewport({ width: 390, height: 800 });
  await open("/s/q3", "owner");
  await openReaderMore(page);
  assert.equal((await lines(page)).includes("Open in the app"), false);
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
  assert.equal(await page.$('.version-list ::-p-text(Restore version)'), null);
  await page.locator(".ver-row:nth-child(2)").click();
  await page.waitForSelector(".version-list ::-p-text(This adds version 4. The other versions stay.)");
  assert.equal(new URL(page.url()).search, "?version=ver-prior");
  let restored: unknown;
  await page.setRequestInterception(true);
  page.on("request", request => {
    if (!request.url().endsWith("/rollback")) return void request.continue();
    restored = JSON.parse(request.postData()!);
    void request.respond({ contentType: "application/json", body: "{}" });
  });
  await page.locator(".version-list ::-p-text(Restore version)").click();
  await page.waitForSelector(".reader-note ::-p-text(Version 2 is restored)");
  assert.deepEqual(restored, { versionId: "ver-prior" });
  await page.waitForFunction(() => !location.search);
});

test("the reader says that it has pinned, unpinned and deleted, and what a download is", async t => {
  const { api, page, open } = await start(t);
  const done: string[] = [];
  await page.setRequestInterception(true);
  page.on("request", request => {
    const { pathname } = new URL(request.url());
    if (!["PUT", "DELETE"].includes(request.method())) return void request.continue();
    done.push(`${request.method()} ${pathname}`);
    void request.respond({ contentType: "application/json", body: "{}" });
  });
  for (const [kind, words] of [["single", "You get the page as a ZIP file."], ["folder", "You get the archive that was uploaded, or else a ZIP file with everything in it."],
    ["document", "You get a ZIP file. The document is in its “original” folder."]] as const) {
    api.changeReader({ kind });
    await open("/s/q3", "member");
    await openReaderMore(page);
    await page.locator(readerItem("Download")).click();
    await page.waitForSelector("dialog[open]");
    assert.deepEqual(await page.$$eval("dialog[open] p", lines => lines.map(line => line.textContent)), [words]);
  }
  await page.keyboard.press("Escape");
  for (const [name, said] of [["Pin", "Pinned"], ["Unpin", "Unpinned"]]) {
    await openReaderMore(page);
    await page.locator(readerItem(name)).click();
    await page.waitForFunction(text => document.querySelector(".reader-word")?.textContent === text, {}, said);
  }
  await openReaderMore(page);
  await page.locator(readerItem("Delete")).click();
  await page.locator("[role=alertdialog] .ds-dialog-foot button:last-child").click();
  // The word is still there in the library.
  await page.waitForSelector(".home-upload-trigger");
  await page.waitForSelector(".ds-toast-title ::-p-text(Deleted)");
  // It goes with the library, and does not stand over the next artifact.
  await page.$eval('main a[href^="/s/"]', link => (link as HTMLElement).click());
  await page.waitForSelector(".fs-frame");
  await page.waitForSelector(".ds-toast-title", { hidden: true, timeout: 1500 });
  assert.deepEqual(done, ["PUT /api/v1/me/pins/q3", "DELETE /api/v1/me/pins/q3", "DELETE /api/v1/artifacts/q3"]);
});

test("a new version is not called older because of a list from before it", async t => {
  const { api, page, open } = await start(t);
  await open("/s/q3", "owner");
  await openReaderMore(page);
  await page.locator(readerItem("Versions")).click();
  await page.waitForSelector(".ver-row");
  const made = { id: "ver-new", number: 4, current: true, source: "upload", fileCount: 1, createdAt: Date.now(), entry: "index.html", byteSize: 1460 };
  api.changeReader({ version: made });
  let reads = 0;
  await page.setRequestInterception(true);
  page.on("request", request => {
    if (!request.url().includes("/q3/versions") || !reads++) return void request.continue();
    void request.respond({ contentType: "application/json", body: JSON.stringify({ versions: [made, { ...made, id: "ver-current", number: 3, current: false }], currentVersionId: made.id }) });
  });
  await page.evaluate(() => window.dispatchEvent(new Event("reslope:official-changed")));
  await page.waitForSelector('[data-artifact-version="ver-new"]');
  await page.waitForSelector('.ver-row[aria-current="true"] ::-p-text(Version 4)');
  assert.equal(await page.$(".reader-state"), null);
});

const NEW = { id: "ver-new", number: 4, current: true, source: "upload", fileCount: 1, createdAt: Date.now(), entry: "index.html", byteSize: 1460 };
const question = "[role=dialog][data-open]:has(.upload-content)";
/** Presses "Upload new version", which opens the file dialog of the browser at once. */
async function chooseNext(t: TestContext, page: Page, name: string) {
  const directory = await mkdtemp(join(tmpdir(), "artifact-web-version-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, name), "<h1>Next</h1>");
  await openReaderMore(page);
  await page.locator(readerItem("Versions")).click();
  await page.waitForSelector(".ver-row");
  const [chooser] = await Promise.all([page.waitForFileChooser(), page.locator(".version-list ::-p-text(Upload new version)").click()]);
  await chooser.accept([join(directory, name)]);
  await page.waitForSelector(question);
}

for (const [from, meanwhile] of [["", ""], ["?version=ver-prior", ""], ["", "?version=ver-prior"]]) {
  const stays = from || meanwhile;
  test(`an upload from ${from || "the newest version"}${meanwhile && ", with an older one opened meanwhile,"} ${stays ? "only offers" : "shows"} the new version`, async t => {
    const { api, page, open } = await start(t);
    api.changeReader({ kind: "single" });
    await open("/s/q3" + from, "owner");
    await chooseNext(t, page, "next.html");
    await page.waitForSelector(".version-list", { hidden: true });
    await page.waitForSelector(question + " button[data-variant=primary]:not(:disabled)");
    assert.match(await page.$eval(question, dialog => dialog.textContent!), /It becomes version 4 of “.+”\. .*The owner and everyone it is shared with will be able to open it\./);
    await page.keyboard.press("Escape");
    await page.waitForSelector(question, { hidden: true });
    await atButton(page, "the question");
    await chooseNext(t, page, "next.html");
    let address = "", published = false, answer = () => {};
    await page.setRequestInterception(true);
    page.on("request", request => {
      if (!request.url().includes("/q3/versions")) return void request.continue();
      if (request.method() !== "POST") {
        const older = ["ver-current", "ver-prior"].map((id, index) => ({ ...NEW, id, number: 3 - index, current: !published && !index }));
        return void request.respond({ contentType: "application/json", body: JSON.stringify({ versions: [...published ? [NEW] : [], ...older], currentVersionId: published ? NEW.id : "ver-current" }) });
      }
      address = request.url();
      answer = () => {
        published = true;
        // An address that names a version goes on getting that one.
        if (!stays) api.changeReader({ kind: "single", version: NEW });
        void request.respond({ contentType: "application/json", body: JSON.stringify({ slug: "q3", versionId: NEW.id }) });
      };
    });
    await page.setViewport({ width: 390, height: 800 });
    await page.locator(question + " button[data-variant=primary]").click();
    await page.waitForSelector(".inline-upload-feedback");
    while (!address) await new Promise(resolve => setTimeout(resolve, 20));
    assert.ok(await page.evaluate(() => {
      const [progress, controls] = [".inline-upload-feedback", ".reader-surface"].map(name => document.querySelector(name)!.getBoundingClientRect());
      return progress.bottom <= controls.top || progress.top >= controls.bottom;
    }), "the progress leaves the controls free");
    if (meanwhile) {
      await openReaderMore(page);
      await page.locator(readerItem("Versions")).click();
      await page.locator(`.ver-row[href$="${meanwhile}"]`).click();
      await page.waitForSelector('[data-artifact-version="ver-prior"]');
    }
    answer();
    await page.waitForSelector(".reader-note ::-p-text(Version 4 is ready)");
    if (stays) await page.waitForSelector(".reader-way-out ::-p-text(Open version 4)");
    await page.waitForSelector(`[data-artifact-version="${stays ? "ver-prior" : "ver-new"}"]`);
    assert.equal(new URL(address).searchParams.get("expected_version"), "ver-current", "also from an older version");
    assert.equal(new URL(address).searchParams.get("expected_access"), "private", "the readers that the question named");
    assert.equal(new URL(page.url()).search, stays);
  });
}

test("the versions stay open until a restore has its answer", async t => {
  const { page, open } = await start(t);
  await open("/s/q3?version=ver-prior", "owner");
  await openReaderMore(page);
  await page.locator(readerItem("Versions")).click();
  const answers: ((status: number) => void)[] = [];
  await page.setRequestInterception(true);
  page.on("request", request => {
    if (!request.url().endsWith("/rollback")) return void request.continue();
    answers.push(status => void request.respond({ status, contentType: "application/json", body: status === 200 ? "{}" : '{"error":"The artifact changed"}' }));
  });
  const restore = page.locator(".version-list ::-p-text(Restore version 2)");
  await restore.click();
  await page.waitForSelector(".version-list button:disabled");
  await page.keyboard.press("Escape");
  await page.locator('.ds-popover [aria-label="Close"]').click();
  await page.locator(".ver-row:nth-child(3)").click();
  await page.mouse.click(60, 300);
  const frame = await frameOf(await page.$(".fs-frame"));
  for (const message of [{ type: "artifact:preview-interaction", dismissReader: true }, { type: "artifact:preview-scroll", direction: "down" }])
    await frame.evaluate(message => window.parent.postMessage(message, "*"), message);
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(new URL(page.url()).search, "?version=ver-prior");
  assert.equal(answers.length, 1);
  answers[0](409);
  await page.waitForSelector(".version-list [role=alert] ::-p-text(The artifact changed)");
  await restore.click();
  await page.waitForFunction(() => !document.querySelector(".version-list [role=alert]"));
  while (answers.length < 2) await new Promise(resolve => setTimeout(resolve, 20));
  answers[1](200);
  await page.waitForSelector(".version-list", { hidden: true });
  await page.waitForFunction(() => !location.search);
});

for (const [from, to] of [[1280, 390], [390, 1280]]) {
  test(`a restore goes on and shows its error when the width changes from ${from} to ${to}px`, async t => {
    const { page, open } = await start(t);
    await page.setViewport({ width: from, height: 800 });
    await open("/s/q3?version=ver-prior", "owner");
    await openReaderMore(page);
    await page.locator(readerItem("Versions")).click();
    const answers: (() => void)[] = [];
    await page.setRequestInterception(true);
    page.on("request", request => {
      if (!request.url().endsWith("/rollback")) return void request.continue();
      answers.push(() => void request.respond({ status: 409, contentType: "application/json", body: '{"error":"The artifact changed"}' }));
    });
    await page.locator(".version-list ::-p-text(Restore version 2)").click();
    await page.waitForSelector(".version-list button:disabled .spin");
    await page.setViewport({ width: to, height: 800 });
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.ok(await page.$(".version-list button:disabled .spin"), "still running");
    answers[0]();
    await page.waitForSelector(".version-list [role=alert] ::-p-text(The artifact changed)");
    const inside = await page.$eval(".version-list", list => { const { left, right } = list.getBoundingClientRect(); return left >= 0 && right <= innerWidth; });
    assert.ok(inside, "the list stays in the window");
    await page.setViewport({ width: from, height: 800 });
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.ok(await page.$(".version-list [role=alert]"), "the error stays");
  });
}

test("a restore or a new name without an answer gives the dialog back", async t => {
  const { page, open } = await start(t);
  const soon = () => page.evaluate(() => { const timeout = AbortSignal.timeout.bind(AbortSignal); AbortSignal.timeout = () => timeout(500); });
  await page.setRequestInterception(true);
  page.on("request", request => {
    if (!request.url().endsWith("/rollback") && request.method() !== "PATCH") void request.continue();
  });
  await open("/s/q3?version=ver-prior", "owner");
  await soon();
  await openReaderMore(page);
  await page.locator(readerItem("Versions")).click();
  await page.locator(".version-list ::-p-text(Restore version 2)").click();
  await page.waitForSelector(".version-list button:disabled");
  await page.waitForSelector(".version-list [role=alert] ::-p-text(Could not restore this version.)");
  await page.locator('.ds-popover [aria-label="Close"]').click();
  await page.waitForSelector(".version-list", { hidden: true });
  await openReaderMore(page);
  await page.locator(readerItem("Rename")).click();
  // Whether the page asks to stay when something wants to take it away.
  const asksToStay = () => page.evaluate(() => !dispatchEvent(new Event("beforeunload", { cancelable: true })));
  assert.equal(await asksToStay(), false);
  await page.locator(".reader-title-input").fill("Another name");
  assert.equal(await asksToStay(), true);
  await page.keyboard.press("Enter");
  await page.waitForSelector("[role=dialog] [role=alert] ::-p-text(Rename failed)");
  // The keyboard comes back to what was typed, and the next letter does not replace it. Only the dialog opens with all of it chosen.
  await page.keyboard.type("s");
  await page.focus("[role=dialog] .ds-button");
  await page.focus(".reader-title-input");
  await page.keyboard.type("!");
  assert.equal(await page.$eval(".reader-title-input", field => (field as HTMLInputElement).value), "Another names!");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".reader-title-input", { hidden: true });
  assert.equal(await asksToStay(), false);
});

test("a restore without a connection leaves the artifact on the screen", async t => {
  const { page, open } = await start(t);
  await open("/s/q3?version=ver-prior", "owner");
  await openReaderMore(page);
  await page.locator(readerItem("Versions")).click();
  await page.waitForSelector(".version-list ::-p-text(Restore version 2)");
  await page.setOfflineMode(true);
  await page.locator(".version-list ::-p-text(Restore version 2)").click();
  await page.waitForSelector(".version-list [role=alert] ::-p-text(Could not restore this version.)");
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.ok(await page.$('[data-artifact-version="ver-prior"] .fs-frame'));
  assert.ok(await page.$(".version-list [role=alert] ::-p-text(Could not restore this version.)"));
});

test("a list from before the open version is not shown when it cannot be read again", async t => {
  const { api, page, open } = await start(t);
  await open("/s/q3", "owner");
  await openReaderMore(page);
  await page.locator(readerItem("Versions")).click();
  await page.waitForSelector(".ver-row");
  api.changeReader({ version: { id: "ver-new", number: 4, current: true, source: "upload", fileCount: 1, createdAt: Date.now(), entry: "index.html", byteSize: 1460 } });
  await page.setRequestInterception(true);
  page.on("request", request => {
    if (!request.url().includes("/q3/versions")) return void request.continue();
    void request.respond({ status: 500, contentType: "application/json", body: '{"error":"Try again later"}' });
  });
  await page.evaluate(() => window.dispatchEvent(new Event("reslope:official-changed")));
  await page.waitForSelector('[data-artifact-version="ver-new"]');
  await page.waitForSelector(".version-list [role=alert] ::-p-text(Could not load the versions.)");
  assert.equal(await page.$(".ver-row"), null);
});

test("a link to another version asks first, unless it opens a tab of its own", async t => {
  const { page, open } = await start(t);
  await open("/s/q3?version=ver-prior", "owner");
  await openReaderMore(page);
  await page.locator(readerItem("Versions")).click();
  await page.waitForSelector(".ver-row");
  const press = (selector: string, metaKey: boolean) => page.$eval(selector, (link, metaKey) => {
    let asked = 0;
    const refuse = (event: Event) => { asked++; event.preventDefault(); };
    let followed: boolean | undefined;
    const last = (event: Event) => { followed = !event.defaultPrevented; event.preventDefault(); };
    window.addEventListener("reslope:before-comment-scope-change", refuse);
    window.addEventListener("click", last);
    link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, metaKey }));
    window.removeEventListener("reslope:before-comment-scope-change", refuse);
    window.removeEventListener("click", last);
    return { asked, followed };
  }, metaKey);
  for (const link of [".ver-row:nth-child(1)", ".reader-way-out"]) {
    if (link === ".reader-way-out") await revealReader(page);
    assert.deepEqual(await press(link, false), { asked: 1, followed: false }, link);
    assert.deepEqual(await press(link, true), { asked: 0, followed: true }, link);
    assert.equal(new URL(page.url()).search, "?version=ver-prior", link);
  }
  await page.locator(".reader-way-out").click();
  await page.waitForFunction(() => !location.search);
});

test("the menu is a part of the controls, and the versions stand 8px above them and hide the artifact", async t => {
  const { page, open } = await start(t);
  for (const width of [1280, 768, 390]) {
    await page.setViewport({ width, height: 800 });
    await open("/s/q3?version=ver-prior", "owner");
    await openReaderMore(page);
    const within = await page.waitForFunction(menu => {
      const [inner, outer] = [menu, ".reader-surface"].map(name => document.querySelector(name)!.getBoundingClientRect());
      return inner.height > 200 && inner.left >= outer.left && inner.right <= outer.right && inner.top >= outer.top && inner.bottom < outer.bottom;
    }, {}, readerMenu);
    assert.ok(within, `menu at ${width}px`);
    if (width === 390) continue;
    await page.locator(readerItem("Versions")).click();
    assert.deepEqual(await page.waitForFunction(() => {
      const popup = document.querySelector(".version-list")?.closest(".ds-popover"), button = document.querySelector(".reader-indicator");
      if (!popup || !button || popup.getAnimations().length) return;
      const { backdropFilter, backgroundColor } = getComputedStyle(popup);
      return { gap: Math.round(button.getBoundingClientRect().top - popup.getBoundingClientRect().bottom), backdropFilter, clear: /\/|rgba|transparent/.test(backgroundColor) };
    }).then(handle => handle.jsonValue()), { gap: 8, backdropFilter: "none", clear: false }, `versions at ${width}px`);
  }
});

test("deleting says what happens, and on a phone the buttons of a dialog are 40px high", async t => {
  const { page, open } = await start(t);
  await page.setViewport({ width: 390, height: 800, isMobile: true, hasTouch: true });
  await open("/s/q3?version=ver-prior", "owner");
  const buttons = (inside: string) => page.$$eval(inside, buttons => buttons.map(button => [button.textContent!.trim(), (button as HTMLElement).offsetHeight]));
  for (const [name, inside, expected] of [
    ["Versions", ".version-list button", ["Restore version 2", "Upload new version"]],
    ["Rename", ".ds-dialog-foot button", ["Cancel", "Save"]],
    ["Delete", ".ds-dialog-foot button", ["Cancel", "Delete"]],
  ] as const) {
    await openReaderMore(page);
    await page.locator(readerItem(name)).click();
    await page.waitForSelector(inside, { visible: true });
    assert.deepEqual(await buttons(inside), expected.map(label => [label, 40]));
    if (name === "Delete") await page.waitForSelector("[role=alertdialog] ::-p-text(It leaves the library and its link stops working.)");
    await page.keyboard.press("Escape");
    await page.waitForSelector(inside, { hidden: true });
  }
  await openReaderMore(page);
  await page.locator('#reader-tools [aria-label="More"]').click();
  await page.waitForSelector(readerMenu, { hidden: true });
  assert.equal(await page.$eval('[aria-label="More"]', button => getComputedStyle(button).backgroundColor), "rgba(0, 0, 0, 0)", "a tap leaves no fill behind");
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

test("the reader names a page that the artifact does not have and leads to its start", async t => {
  const { page, open } = await start(t);
  await page.setViewport({ width: 320, height: 568 });
  await open("/s/q3/missing.html", "owner");
  await page.waitForSelector(".fs-stage [role=alert]");
  assert.equal(await page.$eval(".fs-stage .ds-banner", node => (node as HTMLElement).innerText.replace(/\s+/g, " ")), "This artifact has no page missing.html. Open the start page");
  await page.locator(".fs-stage .ds-banner a").click();
  await page.waitForFunction(() => location.pathname === "/s/q3");
  await page.waitForSelector(".fs-stage [role=alert]", { hidden: true });
});

test("Tab stays inside the versions", async t => {
  const { page, open } = await start(t);
  await open("/s/q3", "owner");
  await openReaderMore(page);
  await page.locator(readerItem("Versions")).click();
  await page.waitForSelector(".ver-row");
  const places = [];
  for (let press = 0; press < 12; press++) {
    await page.keyboard.press("Tab");
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 50)));
    places.push(await page.evaluate(() => { const at = document.activeElement!; return Boolean(at.closest('[aria-label="Versions"]')) && at.getBoundingClientRect().width > 1; }));
  }
  assert.deepEqual(places, places.map(() => true));
});

test("Back to collection returns to what was searched for", async t => {
  const { page, open, api } = await start(t);
  await open("/s/q3?collection=launch");
  await revealReader(page);
  const back = () => page.$eval("[data-viewer-return]", link => link.getAttribute("href"));
  assert.equal(await back(), "/c/launch");
  await page.goto(api.apiUrl + "/c/launch");
  await page.locator(".lib-collection-bar input").fill("plans");
  await page.waitForFunction(() => location.search === "?q=plans");
  assert.equal(await page.$eval(".lib-collection [role=status]", status => status.textContent), "1 artifact found");
  await page.locator('a[href*="/s/q3"]').click();
  await page.waitForSelector(".reader-indicator[data-placed]");
  await revealReader(page);
  assert.equal(await back(), "/c/launch?q=plans");
});

test("Share does not offer a link that was withdrawn meanwhile", async t => {
  const { page, open, api } = await start(t);
  await open("/v/reader-share");
  await revealReader(page);
  api.withdrawShare();
  await page.locator(".reader-share").click();
  await page.waitForFunction(() => document.querySelector("h1")?.textContent === "This link no longer works");
  assert.equal(await page.$(".sharing-copy-button"), null);
});

test("a page that takes its time is announced, but not before a quick one would be there", async t => {
  const { api, page } = await start(t);
  await page.goto(api.apiUrl + "/?scope=public");
  await page.waitForFunction(() => !document.getElementById("web-state"));
  const line = "[role=status] > .ds-progress";
  // The answer for the next page comes when the test says so, or at once.
  await page.evaluate(line => {
    const ask = window.fetch, w = window as unknown as { answer?: () => void; asked: number; after?: number };
    window.fetch = async (...args) => {
      if (new Headers(args[1]?.headers).get("accept")?.includes("reslope")) { w.asked = performance.now(); await new Promise<void>(resolve => { w.answer = resolve; }); }
      return ask(...args);
    };
    new MutationObserver(() => { if (document.querySelector(line)) w.after ??= performance.now() - w.asked; }).observe(document.body, { childList: true, subtree: true });
  }, line);
  const layout = () => page.$eval("main", main => JSON.stringify(main.getBoundingClientRect()));
  const before = await layout();
  await page.locator('main a[href^="/s/"]').click();
  await page.waitForSelector(line, { visible: true });
  const { top, left, width } = await page.$eval(line, node => node.getBoundingClientRect().toJSON());
  assert.deepEqual([top, left, width], [0, 0, 1280], "at the upper edge of the page");
  assert.equal(await page.$eval(line, node => node.parentElement!.textContent), "Loading…");
  assert.equal(await layout(), before, "nothing moves");
  // The question goes out right after the wait has begun.
  assert.ok(await page.evaluate(() => (window as unknown as { after: number }).after) > 250);
  await page.evaluate(() => { (window as unknown as { answer: () => void }).answer(); });
  await page.waitForSelector(".fs-frame");
  await page.waitForFunction(line => !document.querySelector(line), {}, line);
  // The mouse gets no label over the text of the artifact, and a screen reader still has the name.
  assert.deepEqual(await page.$eval(".fs-frame", frame => [(frame as HTMLElement).title, frame.ariaLabel!.startsWith("Preview of ")]), ["", true]);
});

test("the line stays until the artifact is there, and the dark theme waits for it in the dark", async t => {
  const { api, page, open } = await start(t);
  const line = "[role=status] > .ds-progress";
  await page.evaluateOnNewDocument(() => {
    if (top !== window) return;
    localStorage.setItem("reslope:theme", "dark");
    const w = window as unknown as { colors: string[] };
    w.colors = [];
    new MutationObserver(() => {
      const { canvasColor } = document.documentElement.dataset;
      if (canvasColor && w.colors.at(-1) !== canvasColor) w.colors.push(canvasColor);
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-canvas-color"] });
  });
  const colors = () => page.evaluate(() => (window as unknown as { colors: string[] }).colors);
  const says = (color: string) => `<script>parent.postMessage({ __artifactCanvas: "${color}" }, "*")</script>`;
  // Every page says white before it has any style.
  api.changePreview(() => ({ body: `${says("rgb(255, 255, 255)")}<style>body{background:#101820}</style>${says("rgb(16, 24, 32)")}`, wait: 1200 }));
  await open("/s/q3", "owner");
  await page.waitForSelector(line);
  assert.deepEqual(await page.$eval(".fs-frame", frame => [getComputedStyle(frame).backgroundColor, getComputedStyle(frame.parentElement!).backgroundColor]), ["rgb(9, 9, 11)", "rgb(9, 9, 11)"]);
  await page.waitForFunction(() => document.documentElement.dataset.canvasColor === "rgb(16, 24, 32)");
  await page.waitForSelector(line, { hidden: true });
  assert.deepEqual(await colors(), ["#09090b", "rgb(16, 24, 32)"]);
  // One that stays white gets its white, and so does a page that says nothing: its letters are black.
  for (const body of [says("rgb(255, 255, 255)"), "<h1>Silent</h1>"]) {
    api.changePreview(() => ({ body }));
    await open("/s/q3", "owner");
    await page.waitForFunction(() => getComputedStyle(document.querySelector(".fs-frame")!).backgroundColor === "rgb(255, 255, 255)");
  }
});

test("Back from a notification leads to where it was opened", async t => {
  const { api, page, open } = await start(t);
  await open("/s/q3", "member");
  await page.setViewport({ width: 1280, height: 800 });
  await page.goto(api.apiUrl + "/?scope=owned");
  await page.locator("#feed-inbox").click();
  await page.locator("[data-message=reply]").click();
  await Promise.all([page.waitForNavigation(), page.locator('[data-artifact-link][href*="/notifications/reply"]').click()]);
  await page.waitForSelector(".reader-indicator[data-placed]");
  await revealReader(page);
  await page.waitForFunction(() => document.querySelector("[data-viewer-return]")?.getAttribute("href") === "/inbox#reply");
});

test("a notification opens the usual reader with its comment, on the version it was written on", { timeout: 60_000 }, async t => {
  const { api, page, open } = await start(t);
  const conversation = ".comment-conversation [data-message-id=pricing-message]";
  const names = () => page.$$eval("#reader-tools button", buttons => buttons.map(button => button.ariaLabel ?? button.title).filter(name => /^(More|Share)/.test(name)));
  const source = () => page.$eval(".fs-frame", frame => new URL((frame as HTMLElement).dataset.previewSrc!, location.href).search);
  for (const width of [1280, 390]) {
    await page.setViewport({ width, height: 800 });
    await open("/notifications/reply?message=pricing-message&notification=reply", "owner");
    await page.waitForSelector(conversation, { visible: true });
    assert.equal(await page.$(".reader-header"), null, "the reader has no header of its own here");
    // The artifact learns nothing about the notification.
    const address = new URLSearchParams(await source());
    assert.equal(address.get("__artifact_version"), "ver-prior");
    assert.equal(address.has("message") || address.has("notification"), false);
    assert.equal(await page.$eval(".reader-indicator", button => button.ariaLabel!.startsWith("Older version")), true);
  }
  assert.ok(api.requests.some(({ method, path }) => method === "POST" && path === "/api/v1/notifications"), "it counts as read");
  await page.setViewport({ width: 1280, height: 800 });
  await revealReader(page);
  assert.deepEqual((await names()).map(name => name.split(".")[0]), ["More", "Share"]);

  // Whoever has only the discussion, by a link, gets the discussion and nothing that would be refused.
  const asked = api.requests.length;
  await open("/notifications/by-link", "commenter");
  await page.waitForSelector(conversation, { visible: true });
  assert.equal(new URLSearchParams(await source()).get("__artifact_version"), "ver-linked");
  await revealReader(page);
  assert.deepEqual(await names(), []);
  const engagement = () => api.requests.slice(asked).filter(({ path }) => /\/(likes|versions)$/.test(path)).map(({ path }) => path);
  assert.equal(await page.$(".quick-love"), null);
  // Also once the discussion is closed, when the page no longer is about the notification.
  await page.keyboard.press("Escape");
  await page.waitForSelector(conversation, { hidden: true });
  await page.evaluate(() => new Promise(done => setTimeout(done, 300)));
  assert.equal(await page.$(".quick-love"), null);
  assert.deepEqual(engagement(), []);

  // The owner has the likes, also when the comment was written behind a link.
  await open("/notifications/shared-reply", "owner");
  await page.waitForSelector(conversation, { visible: true });
  await revealReader(page);
  await page.waitForSelector(".quick-love", { visible: true });
  assert.ok(engagement().includes("/api/v1/artifacts/q3/likes"));

  const refused = async () => {
    await page.waitForFunction(() => document.querySelector("h1")?.textContent === "You cannot open this discussion");
    assert.equal(await page.$("iframe"), null);
    assert.doesNotMatch(await page.title(), /pricing/i);
  };
  // The server made the page for one person, and by now another one is signed in to this browser.
  await page.setRequestInterception(true);
  const other = (request: HTTPRequest) => void (new URL(request.url()).pathname === "/api/v1/auth/me"
    ? request.respond({ contentType: "application/json", body: JSON.stringify({ oidcEnabled: true, isAdmin: false, user: { id: "somebody-else", displayName: "Other", email: null } }) }) : request.continue());
  page.on("request", other);
  await page.goto(api.apiUrl + "/notifications/reply");
  await refused();
  page.off("request", other);
  await page.setRequestInterception(false);

  // Gone, or never this person's: the same words, and nothing about the artifact.
  api.takeNotifications();
  for (const account of ["owner", undefined]) {
    await page.browser().deleteCookie(...await page.browser().cookies());
    if (account) await page.browser().setCookie({ name: "reslope_session", value: account, domain: "127.0.0.1" });
    await page.goto(api.apiUrl + "/notifications/reply");
    await refused();
  }
});

test("old addresses open the plain reader and keep the share link", async t => {
  const { page, open } = await start(t);
  for (const address of ["/s/q3?panel=data", "/s/q3?presentation=1", "/v/reader-share?presentation=1"]) {
    await open(address, "owner");
    assert.equal(await page.$(`${openReader}, .reader-data-panel`), null, address);
    const source = new URL(await page.$eval(".fs-frame", frame => (frame as HTMLElement).dataset.previewSrc!), page.url());
    assert.equal(source.searchParams.get("__artifact_share"), address.startsWith("/v/") ? "reader-share" : null);
  }
});

test("the reader says when the artifact's page did not arrive, and never of one that is slow or silent", async t => {
  const { api, page, open } = await start(t);
  const banner = ".fs-stage [role=alert]", refused = { status: 502, body: '{"error":"synthetic"}' };
  const shown = async () => { await page.waitForNetworkIdle({ idleTime: 300 }); return page.$(banner); };
  const heads = () => api.requests.filter(({ method, path }) => method === "HEAD" && path === "/api/preview/q3/").length;
  const speaks = "<script>parent.postMessage({ type: 'synthetic' }, '*')</script>";

  // A page that speaks has arrived, whatever its address answers later.
  api.changePreview(head => head ? refused : { body: speaks });
  await open("/s/q3", "owner");
  assert.equal(await shown(), null);
  // A silent page is there when its address answers. The count begins here: a page's word can come just after its load, and then the reader has asked.
  let asked = heads();
  api.changePreview(() => ({ body: "<h1>Silent</h1>" }));
  await open("/s/q3", "owner");
  assert.equal(await shown(), null);
  assert.equal(heads(), ++asked);
  // Not knowing HEAD is no refusal.
  api.changePreview(head => head ? { status: 405, body: "" } : { body: "<h1>Silent</h1>" });
  await open("/s/q3", "owner");
  assert.equal(await shown(), null);
  assert.equal(heads(), ++asked);
  // A slow page has not finished, so nobody asks.
  api.changePreview(head => head ? refused : { body: speaks, wait: 2500 });
  await open("/s/q3", "owner");
  await new Promise(resolve => setTimeout(resolve, 1000));
  assert.equal(await page.$(banner), null);
  assert.equal(heads(), asked);
  assert.equal(await shown(), null);

  for (const width of [1280, 390]) {
    await page.setViewport({ width, height: 800 });
    api.changePreview(() => refused);
    await open("/s/q3", "owner");
    await page.waitForSelector(banner);
    assert.equal(await page.$eval(".fs-stage .ds-banner", node => (node as HTMLElement).innerText.replace(/\s+/g, " ")), "Could not load the artifact. Try again");
    // The controls of the reader stay in reach.
    assert.ok(await page.$eval(".reader-indicator", node => { const { x, y, width, height } = node.getBoundingClientRect(); return node.contains(document.elementFromPoint(x + width / 2, y + height / 2)); }));
    // A second failure says so again, and then the page arrives. The refusal waits until the banner was seen to go.
    const second = Promise.withResolvers<void>();
    api.changePreview(() => ({ ...refused, wait: second.promise }));
    await page.locator(".fs-stage .ds-banner button").click();
    await page.waitForSelector(banner, { hidden: true });
    second.resolve();
    await page.waitForSelector(banner);
    api.changePreview();
    await page.locator(".fs-stage .ds-banner button").click();
    await page.waitForSelector(banner, { hidden: true });
    assert.equal(await shown(), null);
  }
});

test("a screen that fails gives way to a page with a way to try again", async t => {
  const { page, open } = await start(t);
  await open("/s/q3", "owner");
  await revealReader(page);
  // The answer about the sharing has none of its parts, so the dialog cannot be drawn.
  await page.setRequestInterception(true);
  page.on("request", request => void (/\/sharing/.test(request.url()) ? request.respond({ contentType: "application/json", body: "{}" }) : request.continue()));
  await page.locator(".reader-share").click();
  await page.waitForFunction(() => document.querySelector("h1")?.textContent === "Could not load this page");
  assert.doesNotMatch(await page.evaluate(() => document.body.innerText), /Unexpected Application Error|assets\/entry/);
  assert.equal(await page.evaluate(() => document.documentElement.lang), "en");
  await page.locator("::-p-text(Try again)").click();
  await page.waitForSelector(".reader-indicator[data-placed]");
});

test("a named invitation returns through sign-in, asks before joining and opens the regular reader", async t => {
  const { page, api } = await start(t, { bar: true });
  const root = api.apiUrl, logins: string[] = [], joined: string[] = [];
  await page.setRequestInterception(true);
  page.on("request", req => {
    const url = new URL(req.url());
    if (url.pathname === "/api/auth/login") {
      logins.push(url.search);
      void req.respond({ status: 200, contentType: "text/html", body: "Provider" });
    } else if (url.pathname === "/api/v1/shares/app-invite/join") {
      joined.push(req.postData()!);
      void req.respond({ status: 200, contentType: "application/json", body: JSON.stringify({ slug: "q3" }) });
    } else void req.continue();
  });
  await page.goto(root + "/v/share-login");
  await page.waitForFunction(() => !document.getElementById("web-state"));
  await Promise.all([page.waitForNavigation(), page.locator("::-p-text(Sign in as a guest)").click()]);
  assert.deepEqual(logins, ["?return_to=%2Fv%2Fshare-login&guest=1"]);
  await page.browserContext().setCookie({ name: "reslope_session", value: "member", domain: "127.0.0.1" });
  const invite = await page.goto(root + "/v/app-invite");
  assert.equal(invite?.headers()["x-frame-options"], "DENY");
  await page.waitForFunction(() => !document.getElementById("web-state"));
  assert.equal(await page.$("iframe"), null);
  assert.deepEqual(joined, []);
  await Promise.all([page.waitForNavigation(), page.locator("::-p-text(Join app)").click()]);
  assert.deepEqual(joined.map(row => JSON.parse(row)), [{ accountId: "member" }]);
  assert.equal(page.url(), root + "/s/q3");
  await page.waitForSelector(".fs-frame");
});

test("a signed-in reader reviews private data on a phone before publishing a summary", async t => {
  const { api, page, open } = await start(t, { bar: true });
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  api.changeReader({ uses: ["db"], permissions: { canEditContent: false } });
  const path = "data/users/me/private/activities/Monday";
  const preview = { path: "scores/me/activities/Monday", data: { minutes: 23, sport: "Run" } };
  const calls: string[] = [];
  let shared = false;
  await page.setRequestInterception(true);
  page.on("request", req => {
    if (!req.url().includes("/data/personal?")) return void req.continue();
    const input = JSON.parse(req.postData()!);
    calls.push(input.action);
    if (input.action === "share") shared = true;
    const records = [{ path, review: "reviewed", preview, shared: shared ? preview : null }];
    void req.respond({ status: 200, contentType: "application/json", body: JSON.stringify(input.action === "share" ? { ok: true } : { writable: true, records }) });
  });
  await open("/s/q3", "member");
  await page.locator('.reader-bar button[aria-label="More"]').click();
  await page.locator(readerItem("My data")).click();
  await page.waitForSelector('[role="dialog"] code');
  assert.match(await page.$eval('[role="dialog"] code', code => code.textContent!), /"minutes": 23/);
  await page.locator('::-p-aria([name="Share summary"][role="button"])').click();
  await page.waitForSelector('[role="alertdialog"]');
  assert.deepEqual(calls, ["review"]);
  await page.locator('[role="alertdialog"] button[type="submit"]').click();
  await page.waitForSelector('::-p-aria([name="Withdraw summary"][role="button"])');
  assert.deepEqual(calls, ["review", "share", "review"]);
});

test("Share creates a named app invitation, confirms revocation and lets a member leave", async t => {
  const { page, open } = await start(t, { bar: true });
  const email = "friend@example.test", accountId = "synthetic-private-user-id";
  let manager = true, invited = false;
  const writes: unknown[] = [];
  await page.setRequestInterception(true);
  page.on("request", req => {
    const url = new URL(req.url());
    const reply = (value: object) => req.respond({ status: 200, contentType: "application/json", body: JSON.stringify(value) });
    if (url.pathname.endsWith("/artifacts/q3/sharing")) {
      void reply({ siteId: "one", viewerId: accountId, owner: null, canManageSharing: manager, canManageMembers: false,
        audience: "private", visibility: "private", bindings: [], bindingCount: 0, nextCursor: null, appMember: !manager,
        canInviteToApp: manager, appInvitations: invited ? [{ id: "inv", email, joined: false, token: "app_one" }] : [] });
    } else if (url.pathname.endsWith("/artifacts/q3/main-sharing")) {
      void reply({ policy: { audience: "private", comments: false }, revision: 1, links: 0, members: 0 });
    } else if (url.pathname.endsWith("/artifacts/q3/app-access")) {
      writes.push(JSON.parse(req.postData()!));
      invited = req.method() === "POST";
      void reply(invited ? { token: "app_one" } : { ok: true });
    } else void req.continue();
  });
  await open("/s/q3", "member");
  await page.locator(".reader-share").click();
  await page.locator('[aria-label="Invite by email"]').fill(email);
  await page.locator("::-p-text(Create invite link)").click();
  await page.waitForSelector("::-p-text(Copy invite)");
  await page.locator("::-p-text(Revoke access)").click();
  assert.deepEqual(writes, [{ email }]);
  await page.locator('[role="alertdialog"] button ::-p-text(Revoke access)').click();
  await page.waitForSelector("::-p-text(Copy invite)", { hidden: true });
  assert.deepEqual(writes[1], { inviteId: "inv" });
  manager = false;
  await open("/s/q3", "player");
  await page.locator(".reader-share").click();
  await page.locator("::-p-text(Leave app)").click();
  await page.waitForSelector("::-p-text(Previously shared summaries may remain visible.)");
  await page.locator('[role="alertdialog"] button ::-p-text(Leave app)').click();
  await page.waitForFunction(() => location.pathname === "/");
  assert.deepEqual(writes[2], { accountId });
});

test("mobile handoff keeps manual opening after opt-out, resumes on the next visit and excludes edit links", async t => {
  const api = await startFixtureApi(t, { readerFixture: true });
  const origin = "https://pages.example.test";
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: origin }));
  const browser = await openChromium(t, { bar: true });
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.setViewport({ width: 390, height: 800, isMobile: true });
  await page.setUserAgent({ userAgent: "Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Mobile/15E148" });
  await page.setRequestInterception(true);
  page.on("request", async request => {
    if (!request.url().startsWith(origin + "/")) return void request.abort();
    const response = await fetch(api.apiUrl + request.url().slice(origin.length), { headers: request.headers() });
    const headers = Object.fromEntries(response.headers);
    delete headers["content-encoding"];
    delete headers["content-length"];
    await request.respond({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) });
  });
  const client = await page.createCDPSession(), opens: string[] = [];
  await client.send("Page.enable");
  client.on("Page.frameRequestedNavigation", ({ url }) => { if (url.startsWith("dev.reslope.app:")) opens.push(url); });
  const banner = 'aside[aria-label="Open in the app"]';
  const visit = async (query = "") => {
    await page.goto(origin + "/s/q3" + query);
    await page.waitForSelector(".reader-bar");
    await page.waitForFunction(() => !document.getElementById("web-state"));
  };
  await visit();
  await page.waitForSelector(banner);
  assert.equal(await page.$$eval(banner + " button", buttons => buttons.length), 2);
  await page.click(banner + " button:nth-child(2)");
  await page.waitForSelector(banner, { hidden: true });
  await browser.setCookie({ name: "reslope_app", value: "1", domain: "pages.example.test", secure: true, httpOnly: true });
  await visit("?t=secret");
  assert.equal(await page.$(banner), null);
  await visit();
  await page.waitForSelector(banner + " button:nth-child(3)");
  assert.deepEqual(opens.map(url => new URL(url).searchParams.get("url")), [origin + "/s/q3"]);
  const toggle = banner + " button:nth-child(3)";
  const label = () => page.$eval(toggle, button => button.textContent);
  await page.click(toggle);
  assert.equal(await label(), "Turn on automatic opening");
  await visit();
  await page.waitForSelector(toggle);
  assert.equal(await label(), "Turn on automatic opening");
  assert.equal(opens.length, 1);
  await page.click(banner + " button:first-child");
  assert.equal(opens.length, 2);
  assert.equal(opens[1], opens[0]);
  await page.click(toggle);
  assert.equal(await label(), "Turn off automatic opening");
  assert.equal(opens.length, 2, "changing the preference leaves this page open");
  await visit();
  await page.waitForSelector(toggle);
  assert.equal(await label(), "Turn off automatic opening");
  assert.deepEqual(opens, [opens[0], opens[0], opens[0]]);
});
