import type { Page } from "puppeteer-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openScreen } from "./fixtures/screen";
import { sharingApi } from "./fixtures/sharing-api";

const SEARCH = 'input[aria-label="Add people by name or email"]';
const AUDIENCE = 'select[aria-label="Who can open the link"]';
const COMMENTERS = 'select:has(option[value="members"])';
const savesCommenters = ({ method, path }: { method: string; path: string }) => method === "PATCH" && path.endsWith("/comment-settings");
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

  it("leaves direct and inherited roles alone on Enter in people search", async () => {
    await open();
    await page.type(SEARCH, "Ben");
    await shows("Has edit access");
    await page.keyboard.press("Enter");
    expect(await page.$eval(SEARCH, input => [input.value, input.readOnly])).toEqual(["Ben", false]);
    api.setup({ panel: { bindings: [] } });
    await page.locator(SEARCH).fill("Cleo");
    await shows("Workspace admin · full access");
    await page.keyboard.press("Enter");
    expect(await page.$eval(SEARCH, input => [input.value, input.readOnly])).toEqual(["Cleo", false]);
    await page.locator(SEARCH).fill("Dana");
    await shows("views via link");
    await page.keyboard.down("Control");
    await page.keyboard.press("Enter");
    await page.keyboard.up("Control");
    await shows("Dana Evans can edit.");
    expect(api.writes().map(call => call.body)).toMatchObject([{ roleId: "editor" }]);
  });

  it("adds View on Enter when the workspace link is the only access", async () => {
    await open();
    await page.type(SEARCH, "Dana");
    await shows("views via link");
    await page.keyboard.press("Enter");
    await shows("Dana Evans can view.");
    expect(api.writes().map(call => call.body)).toMatchObject([{ subject: { id: "dana" }, roleId: "viewer" }]);
  });

  it("keeps confirmed access and an unsaved change visible during a refresh", async () => {
    await open();
    const hint = () => page.$eval(".unified-footer-status span", node => node.textContent);
    const confirmed = await hint();
    expect(confirmed).toBeTruthy();
    await page.select(AUDIENCE, "private");
    const refresh = api.hold(call => call.method === "GET" && call.path.endsWith("/main-sharing"));
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await refresh.arrived;
    try {
      expect(await hint()).toBe(confirmed);
      expect(await page.$eval(".unified-pending", node => node.textContent)).toContain("→ Private");
      expect(await page.$eval(AUDIENCE, node => node.disabled)).toBe(true);
    } finally { refresh.release(); }
    await page.waitForSelector(`${AUDIENCE}:not(:disabled)`);
    expect(await page.$eval(AUDIENCE, node => node.value)).toBe("private");
    expect(api.writes()).toEqual([]);
  });

  it("never copies a known passcode link alone during or after a failed refresh", async () => {
    api.setup({ panel: { audience: "passcode" }, main: { policy: { audience: "passcode", comments: true }, passcode: "demo" } });
    await open();
    const copyDisabled = () => page.$eval(".sharing-copy-button", node => node.matches(":disabled"));
    expect(await copyDisabled()).toBe(false);
    const refresh = api.hold(call => call.method === "GET" && call.path.endsWith("/main-sharing"));
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await refresh.arrived;
    try {
      expect.soft(await copyDisabled()).toBe(true);
      api.refuse(500, call => call.method === "GET" && call.path.endsWith("/main-sharing"));
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await shows("Could not refresh access");
      expect(await copyDisabled()).toBe(true);
    } finally { refresh.release(); }
  });

  it("returns focus to the same Discover switch after saving", async () => {
    api.setup({ panel: { audience: "anyone" }, main: { policy: { audience: "anyone", comments: true } } });
    await open();
    const toggle = await page.waitForSelector('::-p-aria([name="List in Discover"][role="switch"])');
    await toggle!.click();
    await shows("Sharing settings updated");
    await page.waitForSelector(`${AUDIENCE}:not(:disabled)`);
    expect(await toggle!.evaluate(node => node.isConnected && node === document.activeElement)).toBe(true);
  });

  it.each(["unchecking Discover", "discarding the draft"])("does not replay a failed public link change after %s", async change => {
    await open();
    await page.select(AUDIENCE, "anyone");
    await page.click(".unified-discover");
    api.refuse(500, savesLink);
    await button("Save link access").click();
    await shows("Could not update permissions");
    expect(api.writes()[0].body).toMatchObject({ policy: { audience: "public" } });
    if (change === "unchecking Discover") await page.click(".unified-discover");
    else {
      await button("More sharing options").click();
      await item("Close all sharing…").click();
      await button("Cancel").click();
      await page.waitForFunction(() => document.querySelectorAll('[role="dialog"]').length === 1);
    }
    await button("Try again").click();
    await page.waitForSelector(`${AUDIENCE}:not(:disabled)`);
    expect(api.writes()).toHaveLength(1);
  });

  it("clears the previous success when a save fails", async () => {
    await open();
    await page.locator('::-p-aria([name="Allow comments"][role="switch"])').click();
    await shows("Sharing settings updated");
    await page.waitForSelector(`${AUDIENCE}:not(:disabled)`);
    api.refuse(500, savesLink);
    await page.select(AUDIENCE, "private");
    await button("Save link access").click();
    await shows("Could not update permissions");
    expect(await dialogText()).not.toContain("Sharing settings updated");
  });

  it("retries the last failed viewer choice instead of an earlier comments change", async () => {
    api.setup({ main: { viewerAccess: { choice: "inherit", inherited: "view", effective: "view", source: "installation" } } });
    await open();
    api.refuse(500, savesLink);
    await page.locator('::-p-aria([name="Allow comments"][role="switch"])').click();
    await shows("Could not update permissions");
    const viewer = 'select:has(option[value="inherit"])';
    api.refuse(500, call => call.method === "PUT" && call.path.endsWith("/sharing"));
    await page.select(viewer, "edit");
    await page.waitForSelector(`${viewer}:not(:disabled)`);
    await button("Try again").click();
    await shows("Sharing settings updated");
    expect(api.writes().slice(1).map(call => call.body)).toEqual([{ viewerAccess: "edit" }, { viewerAccess: "edit" }]);
  });

  it.each(["/sharing?panel", "/main-sharing"])("keeps Copy link available without guessing access during loading or failure of %s", async endpoint => {
    await page.goto(screen.origin);
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    await page.setRequestInterception(true);
    let refusing = true;
    page.on("request", request => {
      if (!refusing || !request.url().includes(endpoint)) return request.continue();
      void pending.then(() => request.respond({ status: 500, body: "{}" }));
    });
    const loading = page.waitForRequest(request => request.url().includes(endpoint));
    await page.click("#share");
    await loading;
    await page.waitForSelector(".unified-audience");
    const status = () => page.$eval(".unified-footer-status", node => node.textContent);
    try {
      expect(await page.$(".unified-audience .ds-skeleton")).not.toBeNull();
      expect(await status()).toBe("");
      expect(await page.$(".sharing-copy-button:enabled")).not.toBeNull();
    } finally { release(); }
    await shows("Could not refresh access");
    expect(await page.$eval(".unified-audience", node => node.textContent)).toBe("Link access unavailable");
    expect(await status()).toBe("");
    await page.evaluate(() => { Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => {} } }); });
    await button("Copy link").click();
    await shows("Link copied");
    api.setup({ panel: { audience: "passcode" }, main: { policy: { audience: "passcode", comments: true }, passcode: "demo" } });
    refusing = false;
    await button("Try again").click();
    await page.waitForSelector(`${AUDIENCE}:not(:disabled)`);
    expect(await page.$eval(AUDIENCE, node => node.value)).toBe("passcode");
    expect(await status()).toContain("Link copied");
    expect(api.writes()).toEqual([]);
  });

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

  describe("Who can comment", () => {
    const older = { readerAccess: false };
    const ready = (value: string) => page.waitForSelector(`${COMMENTERS}:not(:disabled)`)
      .then(() => page.waitForFunction((selector, wanted) => document.querySelector<HTMLSelectElement>(selector)?.value === wanted, {}, COMMENTERS, value));
    const toggle = () => page.locator('::-p-aria([name="Allow comments"][role="switch"])').click();

    it.each([
      [false, "login", ["login", "members"]], [false, "members", ["login", "members"]], [false, "off", ["off", "login", "members"]],
      [true, "login", null], [true, "members", ["login", "members"]], [true, "off", null],
    ] as const)("is offered as the stored setting asks (open to all readers: %s, stored: %s)", async (readerAccess, mainPolicy, options) => {
      api.setup({ comments: { readerAccess, mainPolicy }, main: { policy: { audience: "login", comments: mainPolicy !== "off" } } });
      await open();
      expect(await page.$$eval(`${COMMENTERS} option`, nodes => nodes.map(node => (node as HTMLOptionElement).value))).toEqual(options ?? []);
      if (options) expect(await page.$eval(COMMENTERS, node => (node as HTMLSelectElement).value)).toBe(mainPolicy);
    });

    it.each(["login", "members", "off"] as const)("is hidden from people who cannot manage sharing (stored: %s)", async mainPolicy => {
      for (const readerAccess of [false, true]) {
        api.reset();
        api.setup({ panel: { canManageSharing: false, canManageMembers: false }, comments: { readerAccess, mainPolicy } });
        await page.goto(screen.origin);
        await page.click("#share");
        await shows("Members of this organization");
        expect(await dialogText()).not.toContain("Who can comment");
        expect(api.calls.filter(call => call.path.endsWith("/comment-settings"))).toEqual([]);
      }
    });

    it("saves a choice, keeps the keyboard there and lets the next change through", async () => {
      api.setup({ comments: older });
      await open();
      await page.focus(COMMENTERS);
      await page.select(COMMENTERS, "members");
      await shows("Sharing settings updated");
      await ready("members");
      expect(api.writes().map(({ method, body }) => [method, body])).toEqual([["PATCH", { mainPolicy: "members" }]]);
      await page.waitForFunction(selector => document.activeElement?.matches(selector), {}, COMMENTERS);
      await toggle();
      await ready("off");
      expect(api.writes()).toHaveLength(2);
      expect(await dialogText()).not.toContain("Could not");
    });

    it("leaves pausing to the comment switch, which turns comments on for signed-in readers", async () => {
      api.setup({ comments: { ...older, mainPolicy: "members" } });
      await open();
      await toggle();
      await ready("off");
      await toggle();
      await ready("login");
      expect(api.writes().map(({ method, body }) => [method, (body!.policy as { comments: boolean }).comments])).toEqual([["PUT", false], ["PUT", true]]);
    });

    it("turns comments on when someone is chosen while they are paused", async () => {
      api.setup({ comments: { ...older, mainPolicy: "off" }, main: { policy: { audience: "login", comments: false } } });
      await open();
      await page.select(COMMENTERS, "members");
      await ready("members");
      expect(api.writes().map(({ body }) => body)).toEqual([{ mainPolicy: "members" }]);
      expect(await page.$eval('[role="switch"]', node => (node as HTMLInputElement).checked)).toBe(true);
    });

    it("goes away once the discussion is open to every reader", async () => {
      api.setup({ comments: { readerAccess: true, mainPolicy: "members" } });
      await open();
      await page.focus(COMMENTERS);
      await page.select(COMMENTERS, "login");
      await page.waitForSelector(COMMENTERS, { hidden: true });
      await page.waitForFunction(selector => document.activeElement?.matches(selector), {}, AUDIENCE);
    });

    it("shows the stored choice after a refused save and sends it again on request", async () => {
      api.setup({ comments: older });
      await open();
      api.refuse(503, savesCommenters);
      await page.select(COMMENTERS, "members");
      await shows("Could not update permissions. Current settings remain in effect.");
      await ready("login");
      await button("Try again").click();
      await ready("members");
      expect(api.writes().map(({ body }) => body)).toEqual([{ mainPolicy: "members" }, { mainPolicy: "members" }]);
      expect(await dialogText()).not.toContain("Could not update permissions");
    });
  });

  it("refreshes search results after an undo", async () => {
    api.setup({ panel: { audience: "private" }, main: { policy: { audience: "private", comments: true } } });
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
