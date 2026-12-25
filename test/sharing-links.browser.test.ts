import type { Page } from "puppeteer-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openScreen } from "./fixtures/screen";
import { shareLink, sharingApi } from "./fixtures/sharing-api";

const PICKER = 'input[placeholder^="Search by name or email"]';
type Call = { method: string; path: string };
const to = (method: string, end: string) => (call: Call) => call.method === method && call.path.endsWith(end);

describe.skipIf(!process.env.E2E_CHROME)("Independent links and view history in the browser", () => {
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
  const button = (name: string) => page.locator(`::-p-aria([name="${name}"][role="button"])`);
  const shows = (wanted: string) => page.waitForFunction(value => document.body.textContent!.includes(value), {}, wanted);
  const text = () => page.$eval("body", node => node.textContent!);
  /** The control under a field label in the newest dialog, or in one link's card. */
  const field = async (label: string, within: string) => {
    const id = await page.evaluate((name, scope) => {
      const root = [...document.querySelectorAll(scope)].at(-1) ?? document;
      return [...root.querySelectorAll("label")].find(node => node.textContent === name)?.htmlFor;
    }, label, within);
    return `[id="${id}"]`;
  };
  const value = async (label: string) => page.$eval(await field(label, ".ds-dialog"), node => (node as HTMLSelectElement).value);
  const choose = async (label: string, option: string, within = ".ds-dialog") => { await page.select(await field(label, within), option); };
  const openLinks = async () => {
    await page.goto(screen.origin);
    await page.click("#share");
    await button("More sharing options").click();
    await page.locator('::-p-aria([name="Independent sharing links (1)"][role="menuitem"])').click();
    await page.waitForSelector(".share-sec");
  };
  const newLink = async () => {
    await button("New share link").click();
    await shows("Who can open this link");
  };
  const edit = async () => {
    await shows("Client review");
    await page.locator(".share-link-settings summary").click();
  };

  it("starts every new link from the narrowest usual settings", async () => {
    await openLinks();
    await newLink();
    expect([await value("Who can open this link"), await value("Link permissions"), await value("Expiry")]).toEqual(["login", "view", "never"]);
    await choose("Link permissions", "edit");
    expect(await page.$eval(await field("Shared version", ".ds-dialog"), node => node.matches(":disabled"))).toBe(true);
    await choose("Who can open this link", "public");
    await button("Create").click();
    await shows("Link created");
    expect(api.writes()[0].body).toMatchObject({ policy: "public", mode: "edit", versionId: null, expiresInDays: null });
    await newLink();
    expect([await value("Who can open this link"), await value("Link permissions")]).toEqual(["login", "view"]);
  });

  it("locks all new link fields while creating a link", async () => {
    await openLinks();
    await newLink();
    const fields = await Promise.all(["Link permissions", "Shared version", "Who can open this link", "Link name", "Expiry"]
      .map(name => field(name, ".ds-dialog")));
    const creating = api.hold(to("POST", "/shares"));
    await button("Create").click();
    await creating.arrived;
    try {
      expect(await page.$$eval(fields.join(","), nodes => nodes.map(node => node.matches(":disabled")))).toEqual([true, true, true, true, true]);
    } finally { creating.release(); }
    await shows("Link created");
  });

  it("adds the chosen people to a new link and names those it could not add", async () => {
    await openLinks();
    await newLink();
    await choose("Who can open this link", "people");
    await shows("nobody can open this link right now");
    await page.type(PICKER, "ben");
    await page.locator(".share-pick-results button").click();
    await shows("Ben Cole");
    expect(await page.$eval(PICKER, node => node === document.activeElement)).toBe(true);
    await page.type(PICKER, "new@other.test");
    await page.keyboard.press("Enter");
    await shows("This email has never signed in here.");
    api.refuse(503, call => to("POST", "/grants")(call) && (call as { body?: { email?: string } }).body?.email === "new@other.test");
    await button("Create").click();
    await shows("these people could not be added to the list: new@other.test");
    expect(api.writes().map(call => call.body)).toMatchObject([{ policy: "people" }, { userId: "ben" }, { email: "new@other.test" }]);
  });

  it("copies the whole address from one line on a phone, and says so when the clipboard refuses", async () => {
    await page.evaluateOnNewDocument(() => {
      const copied: string[] = [];
      Object.assign(window, { copied });
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => { if (copied.push(text) > 1) throw new Error("no"); } } });
    });
    const url = `https://share.example/v/${"long-address-".repeat(12)}`;
    api.setup({ links: [shareLink("s1", { label: "Client review", url })] });
    await openLinks();
    await page.setViewport({ width: 390, height: 844 });
    await shows("Client review");
    const link = await page.$eval(".copy-field a", node => ({ href: (node as HTMLAnchorElement).href, target: (node as HTMLAnchorElement).target,
      cut: node.scrollWidth > node.clientWidth, lines: node.getClientRects().length, page: document.documentElement.scrollWidth <= innerWidth }));
    expect(link).toEqual({ href: url, target: "_blank", cut: true, lines: 1, page: true });
    await button("Copy the link for Client review").click();
    await shows("Copied");
    expect(await page.evaluate(() => (window as unknown as { copied: string[] }).copied)).toEqual([url]);
    await button("Copy the link for Client review").click();
    await shows("Copy failed. Right-click or long-press the link to copy its address.");
  });

  it("asks before a new link draft is discarded", async () => {
    await openLinks();
    await newLink();
    await choose("Expiry", "7d");
    await button("Cancel").click();
    await shows("Discard this new link draft?");
    await button("Confirm").click();
    await page.waitForFunction(() => !document.body.textContent!.includes("Who can open this link"));
    expect(api.writes()).toEqual([]);
  });

  it("saves changed settings after a review, against the revision that was shown", async () => {
    await openLinks();
    await edit();
    await choose("Who can open", "passcode", ".share-link");
    await shows("Unsaved changes");
    await button("Save link settings").click();
    await shows("Some previous visitors may lose access");
    expect(await page.$eval(".share-confirm-changes", node => node.textContent)).toBe("Who can openSigned-in usersPasscode");
    await button("Confirm and save").click();
    await shows("Saved · applies to the existing link");
    expect(api.writes().map(call => call.body)).toEqual([{ policy: "passcode", expectedRevision: 1 }]);
    await shows("Save this passcode now.");
  });

  it("hides a passcode once the link no longer asks for it", async () => {
    await openLinks();
    await edit();
    for (const policy of ["passcode", "login"]) {
      await choose("Who can open", policy, ".share-link");
      await button("Save link settings").click();
      await button("Confirm and save").click();
      await page.waitForFunction(wanted => document.querySelector(".share-link-meta span")?.textContent === wanted, {}, policy === "login" ? "Signed-in users" : "Passcode");
    }
    expect(await text()).not.toContain("Save this passcode now.");
  });

  it("refreshes instead of overwriting a link that changed elsewhere", async () => {
    await openLinks();
    await edit();
    await choose("Who can open", "public", ".share-link");
    api.setup({ links: [shareLink("client", { label: "Client review", revision: 5, policy: "people" })] });
    await button("Save link settings").click();
    await shows("Anyone who has this link will be able to open it without signing in.");
    await button("Confirm and save").click();
    await shows("This link changed. Review the refreshed settings before saving again.");
    expect(await page.$eval(".share-link-meta span", node => node.textContent)).toBe("Specific people");
    expect(await text()).not.toContain("Unsaved changes");
  });

  it("revokes a link after a warning and moves it to the history", async () => {
    await openLinks();
    await edit();
    await button("Revoke").click();
    await shows("This cannot be undone.");
    await page.locator('[role="alertdialog"] footer button:last-child').click();
    await shows("Expired and revoked links (1)");
    expect(api.writes()).toMatchObject([{ method: "DELETE" }]);
  });

  it("does not claim that there are no links when they could not be loaded", async () => {
    for (let read = 0; read < 2; read++) api.refuse(503, to("GET", "/shares"));
    await openLinks();
    await shows("Refused");
    expect(await text()).not.toContain("No share links yet.");
  });

  it("does not claim that nobody matches when the search failed", async () => {
    await openLinks();
    await newLink();
    await choose("Who can open this link", "people");
    api.refuse(503, to("GET", "/users/search"));
    await page.type(PICKER, "ben");
    await shows("Request failed");
    expect(await text()).not.toContain("No one who has signed in here matches.");
  });

  const openHistory = async () => {
    await page.goto(screen.origin);
    await page.click("#share");
    await button("More sharing options").click();
    await page.locator("::-p-text(Who opened it)").click();
    await page.waitForSelector(".share-views");
  };
  it("lists visits, newest first, and says how each visitor arrived", async () => {
    const visit = (ago: number, more: object) => ({ shareId: null, siteId: "site", userId: null, anonId: "a", ip: null, userAgent: null, viewedAt: Date.now() - ago, ...more });
    api.setup({ views: [visit(7_200_000, {}), visit(60_000, { shareId: "client", userId: "ben", displayName: "Ben Cole" })] });
    await openHistory();
    await page.waitForSelector(".share-view-list li");
    expect(await page.$$eval(".share-view-list li", rows => rows.map(row => [...row.children].map(node => node.textContent)))).toEqual([
      ["Ben Cole", "1 minute ago", 'via "Client review"'], ["Not signed in", "2 hours ago", "Opened directly"]]);
    await button("About external visit data").click();
    await page.waitForSelector('[role="tooltip"]');
    await page.keyboard.press("Escape");
    await page.waitForSelector('[role="tooltip"]', { hidden: true });
    expect(await page.$(".share-views")).not.toBeNull();
  });

  it("does not claim that nobody visited when the history could not be loaded", async () => {
    for (let read = 0; read < 2; read++) api.refuse(503, to("GET", "/views"));
    await openHistory();
    await shows("Refused");
    expect(await text()).not.toContain("Nobody has opened it yet");
  });
});
