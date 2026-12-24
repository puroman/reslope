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
      "GET /versions": { body: { versions, currentVersionId: "id7" } },
      "GET /official": { body: { versions, currentVersionId: "id7", officialVersionId: "id3" } },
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

  it("does not save a half-composed title when Enter accepts a suggestion", async () => {
    await open("title");
    await page.locator("main button").click();
    await page.waitForSelector("main input");
    await page.evaluate(() => { document.querySelector("main input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true })); });
    await settle();
    expect(await page.$("main input")).not.toBeNull();
  });

  it("saves details once and shows them until the page catches up", async () => {
    answers["PATCH "] = { body: { title: "Annual report" } };
    await open("title");
    await page.locator("main button").click();
    await page.waitForSelector("main input");
    await page.keyboard.type("Annual report");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector("main button")?.textContent === "Annual report");
    expect(asked).toEqual(["PATCH "]);
    expect(await page.evaluate(() => document.body.dataset.note)).toBe("Renamed");
  });

  it("removes the history when access ends", async () => {
    await openHistory();
    answers["GET /versions"] = { status: 403, body: { error: "No access" } };
    await page.evaluate(() => { window.dispatchEvent(new Event("reslope:official-changed")); });
    await page.waitForSelector(alert);
    expect([await text(alert), await text(".ver-row")]).toEqual([["No access"], []]);
  });

  it("keeps the version menu during temporary failures and closes it on denial", async () => {
    const allowed = answers["GET /official"];
    await open("official");
    await page.waitForSelector(".official-version-trigger");
    const refresh = () => page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
    for (const status of [429, 503]) {
      answers["GET /official"] = { status, body: {} };
      const refreshed = page.waitForResponse(r => r.url().endsWith("/official") && r.status() === status);
      await refresh();
      await refreshed;
      await settle();
      expect(await page.$(".official-version-trigger")).not.toBeNull();
    }
    answers["GET /official"] = { status: 403, body: {} };
    await refresh();
    await page.waitForSelector(".official-bar", { hidden: true });
    answers["GET /official"] = allowed;
    await refresh();
    await page.waitForSelector(".official-version-trigger");
  });
});
