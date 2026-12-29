import type { IncomingMessage, ServerResponse } from "node:http";
import type { Page } from "puppeteer-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openScreen } from "./fixtures/screen";

type Answer = { status?: number; body?: unknown; text?: string; wait?: Promise<void> };
const DAY = 86_400_000;
const version = (number: number, more = {}) => ({ id: `id${number}`, number, current: false, official: false, fileCount: number, createdAt: Date.now() - (10 - number) * DAY, source: "upload", ...more });

describe.skipIf(!process.env.E2E_CHROME)("Reader panels in the browser", () => {
  let screen: Awaited<ReturnType<typeof openScreen>>, page: Page;
  let answers: Record<string, Answer | ((nth: number) => Answer)>, asked: string[], bodies: unknown[];

  async function api(request: IncomingMessage, response: ServerResponse) {
    const route = `${request.method} ${new URL(request.url!, "http://local").pathname.replace("/api/v1/artifacts/report", "")}`;
    asked.push(route);
    let body = "";
    for await (const chunk of request) body += chunk;
    if (body) bodies.push(JSON.parse(body));
    const found = answers[route] ?? { status: 404, body: {} };
    const answer = typeof found === "function" ? found(asked.filter(item => item === route).length) : found;
    await answer.wait;
    response.writeHead(answer.status ?? 200, { "content-type": answer.text ? "text/html" : "application/json" });
    response.end(answer.text ?? JSON.stringify(answer.body ?? {}));
  }
  beforeAll(async () => { screen = await openScreen("test/fixtures/reader-panels.tsx", api); }, 60_000);
  afterAll(() => screen?.close());
  beforeEach(async () => {
    asked = []; bodies = [];
    // A reader who may open only the current and the official version of a site with seven of them.
    const versions = [version(7, { current: true, actor: { name: "Ada", own: true } }), version(3, { official: true, source: "rollback", actor: { name: "Mei", own: false } })];
    answers = {
      "GET /versions": { body: { versions, currentVersionId: "id7" } },
    };
    await page?.close();
    page = await screen.browser.newPage();
    page.setDefaultTimeout(4000);
    await page.setViewport({ width: 1280, height: 800 });
  });

  const open = (panel: string) => page.goto(`${screen.origin}/${panel}`);
  const press = (name: string) => page.locator(`button ::-p-text(${name})`).click();
  const alert = '[role="alert"]';
  const text = (selector: string) => page.$$eval(selector, found => found.map(item => item.textContent!.trim()));
  const settle = () => new Promise(resolve => setTimeout(resolve, 250));
  const hold = () => { let release = () => {}; const wait = new Promise<void>(resolve => { release = resolve; }); return { wait, release: () => release() }; };
  const note = (wanted: string) => expect.poll(() => page.evaluate(() => document.body.dataset.note)).toBe(wanted);
  async function openHistory(search = "") { await open("history" + search); await page.waitForSelector(".ver-row"); }

  it("lets an artifact's question rest before it can be confirmed", async () => {
    const confirm = '[role="alertdialog"] button[type="submit"]';
    // The moments, from the first sight of the button, at which it could be pressed.
    await page.evaluateOnNewDocument(selector => {
      const watch = (now: number) => {
        const button = document.querySelector<HTMLButtonElement>(selector), seen = window as any;
        if (button) seen.first ??= now;
        if (button && !button.disabled) seen.ready ??= now - seen.first;
        requestAnimationFrame(watch);
      };
      requestAnimationFrame(watch);
    }, confirm);
    const ready = async () => { await page.waitForFunction(() => (window as any).ready !== undefined); return page.evaluate(() => (window as any).ready as number); };
    await open("question?own"); expect(await ready()).toBe(0);
    await open("question"); expect(await ready()).toBeGreaterThan(400);
    await page.click(confirm); await note("opened");

    // Presses in quick succession, and one that is held, are not an answer.
    await open("question");
    const button = (await (await page.waitForSelector(confirm))!.boundingBox())!, at = [button.x + button.width / 2, button.y + button.height / 2] as const;
    for (let press = 0; press < 5; press++) { await page.mouse.click(...at); await settle(); }
    await page.mouse.down(); await settle(); await settle(); await settle(); await page.mouse.up();
    expect(await page.$eval(confirm, item => (item as HTMLButtonElement).disabled)).toBe(true);
    expect(await page.evaluate(() => document.body.dataset.note)).toBeUndefined();
    await page.locator(confirm).click(); await note("opened");

    // No is an answer at once, and has the focus.
    for (const no of [() => press("Cancel"), () => page.keyboard.press("Enter"), () => page.keyboard.press("Escape")]) {
      await open("question"); await page.waitForFunction(() => document.activeElement?.textContent === "Cancel");
      expect(await page.$eval(confirm, item => (item as HTMLButtonElement).disabled)).toBe(true);
      await no(); await note("cancelled");
    }
  });

  it("names downloadable versions as the server numbers them", async () => {
    await open("download"); await page.locator("[data-ui-action=download]").click(); await press("Choose a historical version");
    await page.waitForFunction(() => document.querySelectorAll("dialog option").length > 1);
    expect((await text("dialog option")).map(label => label.split(" ")[0])).toEqual(["Current", "v7", "v3"]);
  });

  it("explains a download that never starts in words", async () => {
    answers["GET /download"] = {};
    await open("download"); await page.locator("[data-ui-action=download]").click();
    const failure = async () => { await page.locator('dialog button[type="submit"]').click(); await page.waitForSelector(alert); return text(alert); };
    const unusable = await failure();
    await page.reload(); await page.locator("[data-ui-action=download]").click();
    await page.setOfflineMode(true);
    expect([unusable, await failure()]).toEqual([["Could not start the download."], ["Could not start the download."]]);
  });

  it("lets the reader give up a download that does not start", async () => {
    const slow = hold();
    answers["GET /download"] = { wait: slow.wait };
    for (const leave of [() => press("Cancel"), () => page.keyboard.press("Escape")]) {
      await open("download"); await page.locator("[data-ui-action=download]").click();
      const dropped = new Promise<void>(resolve => { page.on("requestfailed", request => { if (request.url().includes("/download?")) resolve(); }); });
      await page.locator('dialog button[type="submit"]').click();
      await page.waitForSelector('dialog button[type="submit"]:disabled');
      await leave();
      await page.waitForSelector("dialog", { hidden: true });
      await dropped;
    }
    slow.release();
  });

  it("shows each version with its author, its age and how it was made, and marks the open and the official one", async () => {
    await openHistory();
    expect(await text(".ver-row small")).toEqual(["You · 3 days ago · Uploaded", "Mei · 7 days ago · Restored"]);
    expect(await text(".ver-row .ver-official")).toEqual(["Official"]);
    expect(await text('.ver-row[aria-current="true"]')).toEqual(["Version 7You · 3 days ago · Uploaded"]);
    expect(await page.$$eval(".ver-row", rows => rows.map(row => row.getAttribute("href")))).toEqual(["/history?version=id7", "/history?version=id3"]);
  });

  it("restores only an older version that is open, and says what that does", async () => {
    answers["POST /rollback"] = nth => nth === 1 ? { status: 409, body: { error: "The artifact changed" } } : {};
    await openHistory();
    expect(await text("main button")).toEqual(["Upload new version"]);
    await openHistory("?version=id3");
    expect((await text("main p")).at(-1)).toBe("This adds version 8. The other versions stay.");
    await press("Restore version 3");
    await page.waitForSelector(alert);
    expect(await text(alert)).toEqual(["The artifact changed"]);
    await press("Restore version 3");
    await expect.poll(() => page.evaluate(() => document.body.dataset.note)).toBe("3 is restored");
    expect(bodies).toEqual([{ versionId: "id3" }, { versionId: "id3" }]);
  });

  it("asks once more before it restores over a version that someone published meanwhile", async () => {
    answers["POST /rollback"] = {};
    await openHistory("?version=id3");
    const { versions } = (answers["GET /versions"] as Answer).body as { versions: unknown[] };
    answers["GET /versions"] = { body: { currentVersionId: "id8", versions: [version(8, { current: true }), ...versions] } };
    await press("Restore version 3");
    await page.waitForSelector(alert);
    expect([await text(alert), (await text("main p")).at(-1), bodies]).toEqual([["Version 8 was published meanwhile. Restore version 3 all the same?"], "This adds version 9. The other versions stay.", []]);
    // The keyboard is still at the button.
    await page.keyboard.press("Enter");
    await note("3 is restored");
    expect(bodies).toEqual([{ versionId: "id3" }]);
  });

  it("takes a restore whose answer was lost for done when the new version is there", async () => {
    const { versions } = (answers["GET /versions"] as Answer).body as { versions: unknown[] };
    const added = (own: boolean) => ({ body: { currentVersionId: "id8", versions: [version(8, { current: true, source: "rollback", actor: { name: "Ada", own } }), ...versions] } });
    const lose = async (own: boolean) => {
      answers["GET /versions"] = { body: { versions, currentVersionId: "id7" } };
      answers["POST /rollback"] = () => { answers["GET /versions"] = added(own); return { status: 502, body: {} }; };
      await openHistory("?version=id3");
      await press("Restore version 3");
    };
    await lose(true);
    await expect.poll(() => page.evaluate(() => document.body.dataset.note)).toBe("3 is restored");
    // Somebody else may have restored something at the same moment.
    await lose(false);
    await page.waitForSelector(alert);
    expect(bodies).toEqual([{ versionId: "id3" }, { versionId: "id3" }]);
  });

  it("does not let a late answer bring an old history back", async () => {
    const slow = hold(), old = (answers["GET /versions"] as Answer).body as { versions: unknown[] };
    await openHistory();
    answers["GET /versions"] = nth => nth === 2 ? { body: old, wait: slow.wait } : { body: { ...old, versions: [version(8, { current: true }), ...old.versions] } };
    for (const count of [2, 3]) { await page.evaluate(() => { window.dispatchEvent(new Event("reslope:official-changed")); }); await expect.poll(() => asked.length).toBe(count); }
    await page.waitForFunction(() => document.querySelectorAll(".ver-row").length === 3);
    slow.release();
    await settle();
    expect((await text(".ver-row")).map(row => row.slice(0, 9))).toEqual(["Version 8", "Version 7", "Version 3"]);
  });

  it("renames once, keeps a title that could not be saved, and ignores an unchanged one", async () => {
    answers["PATCH "] = nth => nth === 1 ? { status: 503, body: { error: "Try later" } } : { body: { title: "Annual report" } };
    await open("title");
    await page.waitForSelector(".reader-title-input:focus");
    await page.keyboard.type("Annual report");
    await page.keyboard.press("Enter");
    await page.waitForSelector(alert);
    expect([await text(alert), await page.$eval(".reader-title-input", field => (field as HTMLInputElement).value)]).toEqual([["Try later"], "Annual report"]);
    await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate(() => document.body.dataset.note)).toBe("renamed closed");
    await open("title");
    await page.waitForSelector(".reader-title-input:focus");
    await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate(() => document.body.dataset.note)).toBe(" closed");
    expect(asked.filter(call => call !== "GET ")).toEqual(["PATCH ", "PATCH "]);
  });

  const called = (title: string, id = "id7") => ({ body: { title, version: { id } } });

  it("shows a title that someone else saved meanwhile before it replaces that", async () => {
    answers["PATCH "] = {};
    answers["GET "] = called("Annual plan");
    await open("title");
    await page.waitForSelector(".reader-title-input:focus");
    await page.keyboard.type("Annual report");
    await page.keyboard.press("Enter");
    await page.waitForSelector(alert);
    expect([await text(alert), await page.$eval(".reader-title-input", field => (field as HTMLInputElement).value), bodies])
      .toEqual([["It was renamed to “Annual plan” meanwhile. Save again to replace that."], "Annual report", []]);
    await page.waitForSelector(".reader-title-input:focus");
    await page.keyboard.press("Enter");
    await note("renamed closed");
    expect(bodies).toEqual([{ title: "Annual report" }]);
  });

  it("says that an artifact is gone, and keeps the title that was typed", async () => {
    answers["PATCH "] = { status: 404, body: { error: "site not found" } };
    await open("title");
    await page.waitForSelector(".reader-title-input:focus");
    await page.keyboard.type("Annual report");
    await page.keyboard.press("Enter");
    await page.waitForSelector(alert);
    expect([await text(alert), await page.$eval(".reader-title-input", field => (field as HTMLInputElement).value)]).toEqual([["This artifact is no longer available."], "Annual report"]);
  });

  it.each([
    ["a new version", called("Quarterly report", "id8"), "A new version was published meanwhile. Delete it all the same?", "Quarterly report"],
    ["another title", called("Annual plan"), "It was renamed meanwhile. Delete it all the same?", "Annual plan"],
  ])("asks once more before it deletes an artifact with %s", async (_what, changed, words, title) => {
    answers["DELETE "] = {};
    answers["GET "] = called("Quarterly report");
    await open("delete");
    await page.waitForSelector('[role="alertdialog"]');
    await expect.poll(() => asked).toEqual(["GET "]);
    await settle();
    answers["GET "] = changed;
    await press("Delete");
    await page.waitForSelector(alert);
    expect([await text(alert), await text(".ds-dialog-title"), asked.includes("DELETE ")]).toEqual([[words], [`Delete "${title}"?`], false]);
    // The keyboard is where the question began, and not outside of it.
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Cancel");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await note("deleted closed");
  });

  it.each([["unchanged", called("Quarterly report"), {}], ["gone", { status: 404 }, { status: 404 }], ["unknown", { status: 500 }, {}]])("deletes an artifact that is %s at once", async (_what, now, answer) => {
    answers["GET "] = now;
    answers["DELETE "] = answer;
    await open("delete");
    await page.waitForSelector('[role="alertdialog"]');
    await press("Delete");
    await note("deleted closed");
  });

  it("keeps the dialog and the title as they are while a new title is being saved", async () => {
    const slow = hold();
    answers["PATCH "] = { status: 503, body: { error: "Try later" }, wait: slow.wait };
    await open("title");
    await page.waitForSelector(".reader-title-input:focus");
    await page.keyboard.type("Annual report");
    await page.keyboard.press("Enter");
    await page.waitForSelector(".reader-title-input:disabled");
    expect(await page.$$eval('[role="dialog"] button', buttons => buttons.map(button => button.disabled))).toEqual([true, true, true]);
    await page.keyboard.press("Escape");
    await page.mouse.click(5, 5);
    await settle();
    slow.release();
    await page.waitForSelector(alert);
    expect([await text(alert), await page.evaluate(() => document.body.dataset.note)]).toEqual([["Try later"], undefined]);
    await page.waitForSelector(".reader-title-input:focus");
    await page.keyboard.press("Escape");
    await expect.poll(() => page.evaluate(() => document.body.dataset.note)).toBe(" closed");
  });

  it("shows a placeholder only after a short wait, and no word for it", async () => {
    const slow = hold();
    answers["GET /versions"] = { ...answers["GET /versions"] as Answer, wait: slow.wait };
    await page.evaluateOnNewDocument(() => {
      const seen: Record<string, number> = {};
      const placeholder = () => document.querySelector('.version-list [role="status"]');
      // Noted as it is put in: a slow frame can then only make the wait look longer, never shorter.
      new MutationObserver(() => { if (placeholder()) seen.there ??= performance.now(); }).observe(document, { childList: true, subtree: true });
      const look = () => {
        if (placeholder()?.checkVisibility({ visibilityProperty: true })) seen.visible ??= performance.now();
        requestAnimationFrame(look);
      };
      look();
      Object.assign(window, { seen });
    });
    await open("history");
    await page.waitForFunction(() => (window as unknown as { seen: { visible?: number } }).seen.visible);
    const { there, visible } = await page.evaluate(() => (window as unknown as { seen: Record<string, number> }).seen);
    expect(visible - there).toBeGreaterThan(100);
    expect(await page.$$eval(".version-list *", nodes => nodes.filter(node => /Loading/.test(node.textContent!) && node.children.length === 0).map(node => node.className))).toEqual(["sr-only"]);
    slow.release();
    await page.waitForSelector(".ver-row");
    expect(await page.$('.version-list [role="status"]')).toBeNull();
  });

  it("loads again on Try again, and keeps the versions that were there", async () => {
    const good = answers["GET /versions"] as Answer, bad = { status: 500, body: { error: "Request failed" } };
    answers["GET /versions"] = nth => nth === 1 || nth === 3 ? bad : good;
    await open("history");
    await page.waitForSelector(alert);
    expect(await text(alert)).toEqual(["Could not load the versions."]);
    await press("Try again");
    await page.waitForSelector(".ver-row");
    expect(await page.$(alert)).toBeNull();
    await page.evaluate(() => { window.dispatchEvent(new Event("reslope:official-changed")); });
    await page.waitForSelector(alert);
    expect(await text(".ver-row")).toHaveLength(2);
    await press("Try again");
    await page.waitForFunction(() => !document.querySelector('[role="alert"]'));
    await expect.poll(() => asked.length).toBe(4);
    expect(await text(".ver-row")).toHaveLength(2);
  });

  it("removes the history when access ends", async () => {
    await openHistory();
    answers["GET /versions"] = { status: 403, body: { error: "No access" } };
    await page.evaluate(() => { window.dispatchEvent(new Event("reslope:official-changed")); });
    await page.waitForSelector(alert);
    expect([await text(alert), await text(".ver-row")]).toEqual([["No access"], []]);
    expect(await text("main button")).toEqual([]);
  });
});
