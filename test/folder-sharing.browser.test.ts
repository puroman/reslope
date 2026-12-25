import type { Page } from "puppeteer-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { folderSharingApi } from "./fixtures/folder-sharing-api";
import { openScreen } from "./fixtures/screen";

describe.skipIf(!process.env.E2E_CHROME)("Deleting a folder, moving and default sharing in the browser", () => {
  const api = folderSharingApi();
  let screen: Awaited<ReturnType<typeof openScreen>>, page: Page;

  beforeAll(async () => { screen = await openScreen("test/fixtures/folder-sharing.tsx", api.handle); }, 60_000);
  afterAll(() => screen?.close());
  beforeEach(async () => {
    api.reset();
    await page?.close();
    page = await screen.browser.newPage();
    page.setDefaultTimeout(5000);
    await page.setViewport({ width: 1280, height: 900 });
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  });
  const open = (name: string) => page.goto(`${screen.origin}/?${name}`);
  const button = (name: string) => page.locator(`::-p-aria([name="${name}"][role="button"])`);
  const shows = (wanted: string) => page.waitForFunction(value => document.body.textContent!.includes(value), {}, wanted);
  const text = () => page.$eval("body", node => node.textContent!);
  const ready = (selector = "select") => page.waitForSelector(`${selector}:not(:disabled)`);
  const bodies = () => api.writes().map(call => call.body);
  const confirmed = () => bodies().filter(body => body!.confirmation);
  const audience = async (value: string) => { await ready(); await page.select("select", value); };
  const submitDisabled = () => page.$eval("button[type=submit]", node => (node as HTMLButtonElement).disabled);

  it("deletes a folder that is not shared in one step and says nothing about sharing", async () => {
    api.setup({ scope: { enabled: false } });
    await open("delete");
    await shows("Launch");
    await shows("The artifacts are not deleted. They stay in your library, in no folder.");
    expect(await text()).not.toMatch(/link|private|will have|Continue/i);
    await button("Delete folder").click();
    await shows("closed, saved 1");
    expect(confirmed()).toEqual([{ folderId: "f1", enabled: false, deleteFolder: true, confirmation: "preview-1" }]);
  });

  it("shows what deleting a shared folder changes before the button works", async () => {
    // StrictMode asks twice.
    const previews = [0, 1].map(() => api.hold(({ method }) => method === "POST"));
    await open("delete");
    await Promise.all(previews.map(({ arrived }) => arrived));
    expect(await submitDisabled()).toBe(true);
    for (const { release } of previews) release();
    await ready("button[type=submit]");
    expect(await text()).toMatch(/2 artifacts will have this access.*The folder link stops working for good\. Others may still be able to open the artifacts/s);
    await page.click("summary");
    expect(await page.$$eval("tbody tr", rows => rows.map(row => row.textContent))).toEqual([
      expect.stringMatching(/Pricing and plans.*Members of this workspace.*Signed-in users/), expect.stringMatching(/Quarterly report/)]);
    expect(confirmed()).toEqual([]);
    await button("Delete folder").click();
    await shows("closed, saved 1");
    expect(confirmed()).toHaveLength(1);
  });

  it("asks again with the new preview when the folder changed after the first one", async () => {
    api.setup({ scope: { enabled: false } });
    await open("delete");
    await ready("button[type=submit]");
    api.changeElsewhere({ enabled: true, name: "Launch 2" });
    await button("Delete folder").click();
    await shows("Something changed in the meantime. Check again before you delete the folder.");
    await shows("Launch 2");
    await shows("The folder link stops working for good.");
    await shows("open, saved 0");
    await button("Delete folder").click();
    await shows("closed, saved 1");
    expect(confirmed().map(body => body!.confirmation)).toEqual(["preview-1", "preview-2"]);
  });

  it("does not offer to delete a folder without a preview", async () => {
    for (let call = 0; call < 2; call++) api.refuse(503, ({ method }) => method === "POST");
    await open("delete");
    await shows("Could not load the folder.");
    expect(await submitDisabled()).toBe(true);
    await button("Try again").click();
    await ready("button[type=submit]");
    expect(await page.$("[role=alert]")).toBeNull();
  });

  it.each([401, 403, 404])("shows a refusal (%i) in the server's words, without offering to try again", async status => {
    for (let call = 0; call < 2; call++) api.refuse(status, ({ method }) => method === "GET");
    await open("delete");
    await shows("Refused");
    expect(await submitDisabled()).toBe(true);
    expect(await text()).not.toContain("Try again");
  });

  it("keeps the width and the name of a button that works", async () => {
    await open("delete");
    await ready("button[type=submit]");
    const width = () => page.$eval("button[type=submit]", node => node.getBoundingClientRect().width);
    const before = await width(), held = api.hold(({ method, body }) => method === "POST" && Boolean(body!.confirmation));
    await button("Delete folder").click();
    await held.arrived;
    await page.waitForSelector("button[type=submit][aria-busy=true]");
    expect(await width()).toBe(before);
    expect(await page.$('button[type=submit]::-p-aria([name="Delete folder"][role="button"])')).not.toBeNull();
    held.release();
    await shows("closed, saved 1");
  });

  it("says what a move changes before it happens, also out of a folder", async () => {
    await open("move");
    await shows("Move to Launch");
    await shows("These artifacts will follow the folder's sharing settings.");
    await button("Move and update").click();
    await shows("closed, saved 1");
    expect(bodies()).toEqual([{ slugs: ["report"], folderId: "f1", confirmation: "preview-1" }]);
    await open("out");
    await shows("Move out of the folder");
    await button("Move and update").click();
    await shows("closed, saved 1");
    expect(bodies().at(-1)).toEqual({ slugs: ["report"], folderId: null, confirmation: "preview-1" });
  });

  it("can retry a move after both the move and its new preview failed", async () => {
    await open("move");
    for (let call = 0; call < 2; call++) api.refuse(503, ({ method }) => method === "POST");
    await button("Move and update").click();
    await shows("Refused");
    await button("Move and update").click();
    await shows("closed, saved 1");
  });

  it("shows the new preview when the move no longer matches the one that was confirmed", async () => {
    await open("move");
    api.changeElsewhere();
    await button("Move and update").click();
    await shows("Settings changed. Review the new preview.");
    await shows("2 artifacts will have this access");
    await button("Move and update").click();
    await shows("closed, saved 1");
  });

  it("saves who can open new artifacts at once and can follow the workspace again", async () => {
    api.setup({ scope: { enabled: false } });
    await open("personal");
    await ready();
    expect(await page.$eval("select", node => node.value)).toBe("inherit");
    await page.select("select", "private");
    await shows("Only you and administrators.");
    await ready();
    await page.select("select", "inherit");
    await page.waitForFunction(() => document.querySelector("select")!.value === "inherit" && !document.querySelector("select")!.disabled);
    expect(bodies()).toEqual([{ tenantId: "t1", policy: { audience: "private", comments: true } }, { tenantId: "t1", policy: null }]);
  });

  it("saves organization defaults and explains a missing default organization", async () => {
    await open("organization");
    await audience("tenant");
    await button("Save settings").click();
    await shows("Sharing preferences saved");
    expect(api.writes()).toMatchObject([{ path: "/api/v1/tenants/t1/sharing-defaults", body: { audience: "tenant", comments: true } }]);
    api.setup({ tenant: null });
    await open("personal");
    await shows("Your workspace is not available.");
  });
});
