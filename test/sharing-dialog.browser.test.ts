import type { Page } from "puppeteer-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openScreen } from "./fixtures/screen";
import { sharingApi } from "./fixtures/sharing-api";

const SEARCH = 'input[aria-label="Add people by name or email"]';
const AUDIENCE = 'select[aria-label="Who can open the link"]';
const savesLink = ({ method, path }: { method: string; path: string }) => method === "PUT" && path.endsWith("/main-sharing");

describe.skipIf(!process.env.E2E_CHROME)("Sharing dialog in the browser", () => {
  const api = sharingApi();
  let screen: Awaited<ReturnType<typeof openScreen>>, page: Page;

  beforeAll(async () => { screen = await openScreen("test/fixtures/sharing-dialog.tsx", api.handle); }, 60_000);
  afterAll(() => screen?.close());
  beforeEach(async () => {
    api.reset();
    await page?.close();
    page = await screen.browser.newPage();
    page.setDefaultTimeout(5000);
    await page.setViewport({ width: 1280, height: 900 });
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  });
  const open = async (search = "") => {
    await page.goto(screen.origin + search);
    await page.click("#share");
    await page.waitForSelector(`${AUDIENCE}:not(:disabled)`);
  };
  const button = (name: string) => page.locator(`::-p-aria([name="${name}"][role="button"])`);
  const item = (name: string, role = "menuitem") => page.locator(`::-p-aria([name="${name}"][role="${role}"])`);
  const dialogText = () => page.$$eval('[role="dialog"]', nodes => nodes.map(node => node.textContent).join("\n"));
  const shows = (wanted: string) => page.waitForFunction(value => document.body.textContent!.includes(value), {}, wanted);
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName);

  it("keeps search results on screen while a link change is saved", async () => {
    await open();
    await page.type(SEARCH, "dana");
    await page.waitForSelector(".unified-result");
    const saving = api.hold(savesLink);
    await page.select(AUDIENCE, "private");
    await button("Save link access").click();
    await saving.arrived;
    await shows("Updating permissions…");
    expect(await dialogText()).toContain("Dana Evans");
    expect(await dialogText()).not.toContain("No matching members");
    saving.release();
  });

  it.each([["Close all sharing…", "Close all sharing"], ["Restore folder sharing settings", "Confirm restore"]])(
    "does not repeat a refused and then cancelled action: %s", async (entry, confirm) => {
      await open();
      await button("More sharing options").click();
      await item(entry).click();
      api.refuse(503, savesLink);
      await button(confirm).click();
      await shows("Refused");
      await button("Cancel").click();
      await page.waitForFunction(() => document.querySelectorAll('[role="dialog"]').length === 1);
      await button("Try again").click();
      await page.waitForSelector(`${AUDIENCE}:not(:disabled)`);
      expect(api.writes()).toHaveLength(1);
      expect(await page.$eval(AUDIENCE, node => (node as HTMLSelectElement).value)).toBe("tenant");
    });

  it("returns focus to the access menu after a link change is saved", async () => {
    await open();
    await page.select(AUDIENCE, "private");
    await button("Save link access").click();
    await shows("Sharing settings updated");
    await page.waitForSelector(`${AUDIENCE}:not(:disabled)`);
    await new Promise(resolve => setTimeout(resolve, 200));
    expect(await focused()).toBe("Who can open the link");
  });

  it.each([["", "Share"], ["/?filtered", "Yours"]])("returns the keyboard to the button, or to the heading once the button is gone (%s)", async (search, name) => {
    await open(search);
    await page.select(AUDIENCE, "private");
    await button("Save link access").click();
    await shows("Sharing settings updated");
    await button("Close").click();
    await page.waitForSelector('[role="dialog"]', { hidden: true });
    await page.waitForFunction(() => document.activeElement !== document.body, { timeout: 1500 }).catch(() => {});
    expect(await page.evaluate(() => document.activeElement!.textContent)).toBe(name);
  });

  it("tells a workspace administrator what the comment switch really does", async () => {
    api.setup({ panel: { viewerId: "cleo", requiresManagementReason: true } });
    await page.goto(screen.origin);
    await page.click("#share");
    await page.locator('input[aria-label="Reason for this change"]').fill("Access review");
    await button("Use reason").click();
    await page.waitForSelector(`${AUDIENCE}:not(:disabled)`);
    await button("About Allow comments").click();
    await shows("Readers can see comments. Sign in to post.");
  });

  it("refreshes search results after an undo", async () => {
    await open();
    await page.type(SEARCH, "dana");
    await page.waitForSelector(".unified-result");
    await page.keyboard.press("Enter");
    await shows("Dana Evans can view. Link access unchanged.");
    await page.type(SEARCH, "dana");
    await shows("Has view access");
    await button("Undo").click();
    await shows("Undone. Access is back as it was.");
    await page.waitForFunction(() => !document.body.textContent!.includes("Has view access"));
    await button("Edit access for Dana Evans").click();
    await shows("Dana Evans can edit. Link access unchanged.");
  });
});
