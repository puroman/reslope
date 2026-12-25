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
  async function openHistory(search = "") { await open("history" + search); await page.waitForSelector(".ver-row"); }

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
    expect(asked).toEqual(["PATCH ", "PATCH "]);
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

  it("removes the history when access ends", async () => {
    await openHistory();
    answers["GET /versions"] = { status: 403, body: { error: "No access" } };
    await page.evaluate(() => { window.dispatchEvent(new Event("reslope:official-changed")); });
    await page.waitForSelector(alert);
    expect([await text(alert), await text(".ver-row")]).toEqual([["No access"], []]);
  });
});
