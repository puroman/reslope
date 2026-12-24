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
    const versions = [version(7, { current: true }), version(3, { official: true, source: "rollback" })];
    answers = {
      "GET /versions": { body: { versions, currentVersionId: "id7", officialRevision: 4, canManageOfficial: true } },
      "GET /official": { body: { versions, currentVersionId: "id7", officialVersionId: "id3", officialRevision: 4, officialSetAt: 1, canManage: true } },
      "GET /admin-activity": { body: { entries: [{ id: "a", action: "site.take_down", at: Date.UTC(2026, 0, 2), reason: "Reported" }], truncated: false } },
    };
    await page?.close();
    page = await screen.browser.newPage();
    page.setDefaultTimeout(4000);
    await page.setViewport({ width: 1280, height: 800 });
  });

  const open = (panel: string) => page.goto(`${screen.origin}/${panel}`);
  const press = (name: string) => page.locator(`button ::-p-text(${name})`).click();
  const drawer = '[role="dialog"]', alert = '[role="alert"]';
  const text = (selector: string) => page.$$eval(selector, found => found.map(item => item.textContent!.trim()));
  const settle = () => new Promise(resolve => setTimeout(resolve, 250));
  const hold = () => { let release = () => {}; const wait = new Promise<void>(resolve => { release = resolve; }); return { wait, release: () => release() }; };
  async function openHistory() { await open("history"); await press("Version history"); await page.waitForSelector(".ver-row"); }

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
    expect([unusable, await failure()]).toEqual([["Failed to download"], ["Failed to download"]]);
  });

  it("keeps a tag that could not be saved in the field", async () => {
    answers["PUT /tags"] = { status: 503, body: { error: "Try later" } };
    await open("tags"); await page.locator(".tag-trigger").click();
    await page.locator(".tag-add-input").fill("board"); await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate(() => document.body.dataset.note)).toBe("Try later");
    expect([await text(".reader-tag"), await page.$eval(".tag-add-input", field => (field as HTMLInputElement).value)]).toEqual([["#report"], "board"]);
    answers["PUT /tags"] = { body: { tags: ["board", "report"] } };
    await page.locator(".tag-add-input:enabled").click(); await page.keyboard.press("Enter");
    await expect.poll(() => text(".reader-tag")).toEqual(["#board", "#report"]);
    await expect.poll(() => page.$eval(".tag-add-input", field => (field as HTMLInputElement).value)).toBe("");
  });

  it("shows tags that changed elsewhere", async () => {
    await open("tags"); await press("Newer tags");
    await expect.poll(() => text(".tag-trigger")).toEqual(["Tags 2"]);
  });

  it("offers the data that can be copied, and only an empty copy once the owner has refused", async () => {
    answers["GET /fork"] = { body: { data: { state: "ready", documents: 1, collections: 2 } } };
    answers["POST /fork"] = nth => nth === 1 ? { status: 403, body: { error: "Off", code: "data_copy_disabled" } } : { body: { slug: "copy" } };
    await open("copy");
    await page.locator('[role="radio"][data-unchecked], [role="radio"][aria-checked="false"]').click();
    expect((await text('[role="dialog"]'))[0]).toContain("1 readable document · 2 collections");
    await press("Create copy");
    await page.waitForFunction(() => document.body.textContent!.includes("The owner has turned off copying data for this site."));
    await press("Create copy");
    await expect.poll(() => page.evaluate(() => document.body.dataset.note)).toBe("copy");
    expect(bodies).toEqual([{ data: "copy", source_version_id: "id7" }, { data: "empty", source_version_id: "id7" }]);
  });

  it("still allows an empty copy when the data cannot be checked", async () => {
    answers["GET /fork"] = { status: 503, body: {} };
    answers["POST /fork"] = { status: 413, body: { error: "Too much", code: "quota_exceeded" } };
    await open("copy");
    await page.waitForSelector(alert);
    const unread = await text(alert);
    await press("Create copy");
    await expect.poll(async () => [unread, await text(alert)]).toEqual([["Could not check which data can be copied."], ["This copy exceeds the storage or document limit."]]);
  });

  it("saves the owner's choice about copies", async () => {
    answers["PATCH /fork"] = { status: 500, body: {} };
    await open("copy-settings");
    await page.locator('[role="dialog"] input').click();
    await press("Save settings");
    await page.waitForSelector(alert);
    answers["PATCH /fork"] = { body: { allowCopy: false } };
    await press("Save settings");
    await expect.poll(() => page.evaluate(() => document.body.dataset.note)).toBe("saved");
    expect(bodies).toEqual([{ allowCopy: false }, { allowCopy: false }]);
  });

  it("moves focus into an open drawer, keeps it there and gives it back", async () => {
    await openHistory();
    const inside = () => page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')));
    await expect.poll(inside).toBe(true);
    for (let step = 0; step < 14; step++) { await page.keyboard.press("Tab"); await expect.poll(inside).toBe(true); }
    await page.keyboard.press("Escape");
    await page.waitForSelector(drawer, { hidden: true });
    expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe("Version history");
  });

  it("closes only the topmost dialog on Escape", async () => {
    await openHistory();
    for (const [name, dialog] of [["Roll back to this version", '[role="alertdialog"]'], ["Download this version", "dialog[open]"]]) {
      await page.evaluate(label => { [...document.querySelectorAll<HTMLButtonElement>(".ver-row button")].filter(button => button.textContent!.trim() === label).pop()!.click(); }, name);
      await page.waitForSelector(dialog);
      await settle();
      await page.keyboard.press("Escape");
      await page.waitForSelector(dialog, { hidden: true });
      expect(await page.$(drawer), name).not.toBeNull();
    }
  });

  it("rolls back after a question and stays open", async () => {
    answers["POST /rollback"] = {};
    await openHistory();
    asked = [];
    await page.locator(".ver-row:last-child ::-p-text(Roll back to this version)").click();
    await page.locator('[role="alertdialog"] button[data-variant="primary"]').click();
    await expect.poll(() => asked).toEqual(["POST /rollback", "GET /versions"]);
    await settle();
    expect(await page.$(drawer)).not.toBeNull();
    expect(await page.evaluate(() => document.body.dataset.note)).toBe("rolled back");
  });

  it("refreshes an open history quietly and keeps a failure on screen", async () => {
    answers["PUT /official"] = { status: 409, body: { error: "The official version changed" } };
    await openHistory();
    await press("Set as official version");
    await page.waitForSelector(alert);
    const slow = hold();
    answers["GET /versions"] = { ...answers["GET /versions"] as Answer, wait: slow.wait };
    await page.evaluate(() => { window.dispatchEvent(new Event("reslope:official-changed")); });
    await settle();
    const shown = [await text(`${drawer} p`), await text(alert)];
    slow.release();
    expect(shown).toEqual([[], ["The official version changed. Choose again."]]);
  });

  it("reads the history once after changing the official version", async () => {
    answers["PUT /official"] = {};
    await openHistory();
    asked = [];
    await press("Set as official version");
    await settle();
    expect(asked).toEqual(["PUT /official", "GET /versions"]);
  });

  it("does not let a late answer bring an old history back", async () => {
    const slow = hold(), old = (answers["GET /versions"] as Answer).body as { versions: unknown[] };
    await openHistory();
    answers["GET /versions"] = nth => nth === 2 ? { body: old, wait: slow.wait } : { body: { ...old, versions: [version(8, { current: true }), ...old.versions] } };
    for (const count of [2, 3]) { await page.evaluate(() => { window.dispatchEvent(new Event("reslope:official-changed")); }); await expect.poll(() => asked.length).toBe(count); }
    await page.waitForFunction(() => document.querySelectorAll(".ver-row").length === 3);
    slow.release();
    await settle();
    expect(await text(".ver-num")).toEqual(["v8", "v7", "v3"]);
  });

  it.each([["a proxy page", { status: 502, text: "<html>Bad gateway</html>" }], ["an empty refusal", { status: 500, body: {} }]])("explains %s in words", async (_name, failure) => {
    answers["PUT /official"] = failure;
    await openHistory();
    await press("Set as official version");
    await settle();
    const inHistory = await text(alert);
    await open("official");
    await page.locator(".official-version-trigger").click();
    await page.locator(".official-designate").click();
    await page.locator('[role="alertdialog"] button[type="submit"]').click();
    await page.waitForSelector(".official-feedback");
    answers["GET /versions"] = failure;
    const inOfficial = await text(".official-feedback");
    await open("download"); await page.locator("[data-ui-action=download]").click(); await press("Choose a historical version");
    await page.waitForSelector(alert);
    expect([inHistory, inOfficial, await text(alert)]).toEqual([
      ["Could not change the official version"], ["Could not change the official version×"], ["Failed to load"],
    ]);
  });

  it.each(["title", "description"])("does not save a half-composed %s when Enter accepts a suggestion", async field => {
    await open(field);
    await page.locator("main button").click();
    await page.waitForSelector("main input");
    await page.evaluate(() => { document.querySelector("main input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true })); });
    await settle();
    expect(await page.$("main input")).not.toBeNull();
  });

  it("saves details once and shows them until the page catches up", async () => {
    answers["PATCH "] = { body: { title: "Annual report" } };
    answers["PUT /description"] = { body: { description: null } };
    await open("title");
    await page.locator("main button").click();
    await page.waitForSelector("main input");
    await page.keyboard.type("Annual report");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector("main button")?.textContent === "Annual report");
    await open("description");
    await page.locator("main button").click();
    await page.waitForSelector("main input");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector("main button")?.textContent === "Add description");
    expect(asked).toEqual(["PATCH ", "PUT /description"]);
    expect(await page.evaluate(() => document.body.dataset.note)).toBe("Description removed");
  });

  it("removes the history when access ends", async () => {
    await openHistory();
    answers["GET /versions"] = { status: 403, body: { error: "No access" } };
    await page.evaluate(() => { window.dispatchEvent(new Event("reslope:official-changed")); });
    await page.waitForSelector(alert);
    expect([await text(alert), await text(".ver-row")]).toEqual([["No access"], []]);
  });

  it("confirms the revision that was shown even when a newer one arrives", async () => {
    await open("official");
    await page.locator(".official-version-trigger").click();
    await page.locator(".official-designate").click();
    await page.waitForSelector('[role="alertdialog"]');
    answers["GET /official"] = { body: {
      versions: [version(7, { current: true })], currentVersionId: "id7", canManage: true, officialRevision: 5,
    } };
    answers["PUT /official"] = { status: 409 };
    await page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
    await page.waitForSelector(".official-version-link", { hidden: true });
    await press("Confirm");
    await page.waitForSelector(".official-feedback");
    expect(bodies).toEqual([{ versionId: "id7", expectedRevision: 4 }]);
    expect((await text(".official-feedback"))[0]).toContain("Choose again");
  });

  it("keeps the version menu during temporary failures and closes it and its confirmation on denial", async () => {
    const allowed = answers["GET /official"];
    await open("official");
    await page.locator(".official-version-trigger").click();
    await page.locator(".official-designate").click();
    await page.waitForSelector('[role="alertdialog"]');
    for (const status of [429, 503]) {
      answers["GET /official"] = { status, body: {} };
      const refreshed = page.waitForResponse(r => r.url().endsWith("/official") && r.status() === status);
      await page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
      await refreshed;
      await settle();
      expect(await page.$(".official-version-trigger")).not.toBeNull();
      expect(await page.$('[role="alertdialog"]')).not.toBeNull();
    }
    answers["GET /official"] = { status: 403, body: {} };
    await page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
    await page.waitForSelector(".official-bar", { hidden: true });
    await page.waitForSelector('[role="alertdialog"]', { hidden: true });
    answers["GET /official"] = { status: 503, body: {} };
    await page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
    await settle();
    expect(await page.$(".official-bar")).toBeNull();
    answers["GET /official"] = allowed;
    await page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
    await page.waitForSelector(".official-version-trigger");
    expect(await page.$('[role="alertdialog"]')).toBeNull();
  });

  it("lists what administrators did", async () => {
    await open("activity"); await press("Administrator activity");
    await page.waitForSelector(".admin-activity-row");
    expect(await text(".admin-activity-row b, .admin-activity-row em")).toEqual(["Taken down by an administrator", "Reported"]);
  });
});
