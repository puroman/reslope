import type { Page } from "puppeteer-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { folderSharingApi } from "./fixtures/folder-sharing-api";
import { openScreen } from "./fixtures/screen";

describe.skipIf(!process.env.E2E_CHROME)("Folder, move, bulk and default sharing in the browser", () => {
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
  const audience = async (value: string) => { await ready(); await page.select("select", value); };
  const submitDisabled = () => page.$eval("button[type=submit]", node => (node as HTMLButtonElement).disabled);

  it("reviews a new audience before it applies to the folder, and keeps the choice on Back", async () => {
    await open("folder");
    await ready();
    expect(await submitDisabled()).toBe(true);
    await audience("anyone");
    await button("Save").click();
    await shows("Review sharing changes");
    await shows("2 artifacts will follow these settings");
    await button("Back").click();
    await ready();
    expect(await page.$eval("select", node => node.value)).toBe("anyone");
    await button("Save").click();
    await button("Save changes").click();
    await shows("Sharing settings updated");
    expect(bodies().at(-1)).toEqual({ folderId: "f1", enabled: true, policy: { audience: "anyone", comments: true }, confirmation: "preview-1" });
    await shows("open, saved 1");
  });

  it("saves a change that needs no review at once, unless the folder changed meanwhile", async () => {
    await open("folder");
    await ready();
    await page.click('[role="switch"], input[type="checkbox"]');
    await button("Save").click();
    await shows("Sharing settings updated");
    expect(bodies().map(body => body!.confirmation)).toEqual([undefined, "preview-1"]);
    api.changeElsewhere();
    await page.click('[role="switch"], input[type="checkbox"]');
    await button("Save").click();
    await shows("Review sharing changes");
    expect(bodies()).toHaveLength(3);
  });

  it("stops sharing with the saved settings, not with a choice that was never saved", async () => {
    await open("folder");
    await audience("anyone");
    await page.click('summary[aria-label="More sharing options"]');
    await button("Stop folder sharing").click();
    await shows("The folder link stops working for good.");
    await shows("Restoring defaults does not mean private.");
    await button("Continue").click();
    await button("Stop and restore").click();
    await shows("closed, saved 1");
    for (const body of bodies()) expect(body).toMatchObject({ enabled: false, policy: { audience: "tenant", comments: true } });
  });

  it("calls the first step of stopping all-sites sharing Continue, because it only opens the review", async () => {
    await open("all");
    await ready();
    await page.click('summary[aria-label="More sharing options"]');
    await button("Stop library sharing").click();
    await shows("The library link stops working for good.");
    await shows("Stop library sharing?");
    await ready("button[type=submit]");
    const label = () => page.$eval("button[type=submit]", node => node.textContent);
    expect(await label()).toBe("Continue");
    await button("Continue").click();
    await shows("2 artifacts will follow these settings");
    expect(await label()).toBe("Stop and restore");
    expect(bodies()).toMatchObject([{ folderId: null, enabled: false }]);
    await button("Stop and restore").click();
    await shows("closed, saved 1");
    expect(bodies().at(-1)).toMatchObject({ folderId: null, enabled: false, confirmation: "preview-1" });
  });

  it("deletes a folder only after a review", async () => {
    await open("delete");
    await shows("They will move to Unfiled.");
    await button("Continue").click();
    await button("Delete folder").click();
    await shows("closed, saved 1");
    expect(bodies()).toMatchObject([{ enabled: false, deleteFolder: true }, { enabled: false, deleteFolder: true, confirmation: "preview-1" }]);
  });

  /** SHARING_SHOTS=<folder> saves the first step of the three confirmations. */
  it.runIf(process.env.SHARING_SHOTS)("saves screenshots", async () => {
    for (const width of [1280, 390]) for (const theme of ["light", "dark"]) for (const name of ["folder", "all", "delete"]) {
      await page.setViewport({ width, height: width === 390 ? 844 : 800 });
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }, { name: "prefers-reduced-motion", value: "reduce" }]);
      await open(name);
      if (name !== "delete") {
        await page.locator('summary[aria-label="More sharing options"]').click();
        await button(name === "folder" ? "Stop folder sharing" : "Stop library sharing").click();
      }
      await shows("Restoring defaults does not mean private.");
      await page.waitForSelector("button[type=submit]:not(:disabled)");
      await page.screenshot({ path: `${process.env.SHARING_SHOTS}/${{ folder: "stop", all: "stop-all" }[name] ?? name}-${width}-${theme}.png` as `${string}.png` });
    }
  }, 60_000);

  it("shows the folder link for copying by hand when the clipboard refuses", async () => {
    await page.evaluateOnNewDocument(() => { Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("no")) } }); });
    await open("folder");
    await button("Copy link").click();
    await shows("Copy failed. Select and copy the link.");
    expect(await page.$eval('input[aria-label="Sharing link"]', node => (node as HTMLInputElement).value)).toBe(`${screen.origin}/c/folder-token`);
  });

  it("does not save an organization audience that this person can no longer choose", async () => {
    api.setup({ scope: { canSelectOrganization: false, enabled: false } });
    await open("all");
    await ready();
    expect(await page.$eval("select", node => [node.value, node.options.length])).toEqual(["", 4]);
    expect(await submitDisabled()).toBe(true);
    await audience("login");
    expect(await submitDisabled()).toBe(false);
  });

  it("previews every folder before moving there", async () => {
    await open("move");
    await shows("0 artifacts will follow these settings");
    await page.select("select", "f1");
    await shows("These artifacts will follow the folder's sharing settings.");
    await button("Move and update").click();
    await shows("closed, saved 1");
    expect(bodies().at(-1)).toEqual({ slugs: ["pricing", "report"], folderId: "f1", confirmation: "preview-1" });
  });

  it("can retry a move after both the move and its new preview failed", async () => {
    await open("dropped");
    for (let call = 0; call < 2; call++) api.refuse(503, ({ method }) => method === "POST");
    await button("Move and update").click();
    await shows("Refused");
    await button("Move and update").click();
    await shows("closed, saved 1");
  });

  it("shows the new preview when the move no longer matches the one that was confirmed", async () => {
    await open("dropped");
    api.changeElsewhere();
    await button("Move and update").click();
    await shows("Settings changed. Review the new preview.");
    await shows("2 artifacts will follow these settings");
    await button("Move and update").click();
    await shows("closed, saved 1");
  });

  it("changes only what was chosen for the selected sites", async () => {
    await open("bulk");
    await ready("fieldset.sharing-audiences");
    expect(await submitDisabled()).toBe(true);
    await page.select("select", "false");
    await button("Apply to 2 sites").click();
    await shows("saved 1");
    expect(bodies().slice(-2)).toEqual([undefined, "preview-1"].map(confirmation => ({ slugs: ["pricing", "report"], changes: { comments: false }, expectedSnapshot: "snapshot-1", ...(confirmation && { confirmation }) })));
  });

  it("asks before opening the sites to anyone and lists them in Discover only when told to", async () => {
    await open("bulk");
    await ready("fieldset.sharing-audiences");
    await page.click('input[value="anyone"]');
    await shows("One site will use custom settings");
    await button("Apply to 2 sites").click();
    await shows("0 of 2 sites already listed in Discover");
    await button("Back").click();
    await page.waitForSelector('[role="alertdialog"]', { hidden: true });
    await button("Apply to 2 sites").click();
    await page.waitForSelector('[role="alertdialog"] input');
    await page.click('[role="alertdialog"] input');
    await shows("2 sites will be listed in Discover");
    await button("Allow access and list").click();
    await shows("saved 1");
    expect(bodies().filter(body => body!.confirmation)).toMatchObject([{ changes: { audience: "anyone", listInDiscover: true } }]);
  });

  it("shows a mixed Discover checkbox when only some sites are listed, and leaves those listings alone", async () => {
    api.setup({ sites: [{ policy: { audience: "public", comments: true } }] });
    await open("bulk");
    await ready("fieldset.sharing-audiences");
    await page.click('input[value="anyone"]');
    await button("Apply to 2 sites").click();
    await shows("1 of 2 sites already listed in Discover");
    const mixed = () => page.$eval('[role="alertdialog"] input', node => (node as HTMLInputElement).indeterminate);
    expect(await mixed()).toBe(true);
    await button("Allow access").click();
    await shows("saved 1");
    expect(bodies().at(-1)!.changes).toEqual({ audience: "anyone" });
  });

  it("keeps the choice and asks for a refresh when the sites changed or the result is unknown", async () => {
    await open("bulk");
    await ready("fieldset.sharing-audiences");
    await page.click('input[value="login"]');
    api.changeElsewhere();
    await button("Apply to 2 sites").click();
    await shows("Sharing settings changed. Refresh before applying your changes.");
    expect(await submitDisabled()).toBe(true);
    await button("Refresh current settings").click();
    await ready("button[type=submit]");
    api.refuse(503, ({ body }) => Boolean(body?.confirmation));
    await button("Apply to 2 sites").click();
    await shows("Could not confirm whether sharing was updated.");
    await button("Refresh current settings").click();
    await ready("button[type=submit]");
    expect(await page.$eval('input[value="login"]', node => (node as HTMLInputElement).checked)).toBe(true);
    api.refuse(403, () => true);
    await button("Apply to 2 sites").click();
    await button("Close and update selection").click();
    await shows("closed, saved 0");
  });

  it("saves personal defaults and stops saying so once they are edited again", async () => {
    await open("personal");
    await shows("Source: tenant defaults");
    await page.click('input[value="custom"]');
    await audience("private");
    await button("Save settings").click();
    await shows("Sharing preferences saved");
    expect(bodies()).toEqual([{ tenantId: "t1", policy: { audience: "private", comments: true } }]);
    await page.select("select", "anyone");
    await page.waitForFunction(() => document.querySelector("select")!.value === "anyone");
    expect(await text()).not.toContain("Sharing preferences saved");
    await button("Restore inheritance").click();
    await button("Save settings").click();
    await shows("Sharing preferences saved");
    expect(bodies().at(-1)).toEqual({ tenantId: "t1", policy: null });
  });

  it("saves organization defaults and explains a missing default organization", async () => {
    await open("organization");
    await audience("tenant");
    await button("Save settings").click();
    await shows("Sharing preferences saved");
    expect(api.writes()).toMatchObject([{ path: "/api/v1/tenants/t1/sharing-defaults", body: { audience: "tenant", comments: true } }]);
    api.setup({ tenant: null });
    await open("personal");
    await shows("Your default publishing tenant is unavailable.");
  });
});
