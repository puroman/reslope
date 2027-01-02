import type { ElementHandle, Page } from "puppeteer-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openScreen } from "./fixtures/screen";
import { binding, PEOPLE, sharingApi } from "./fixtures/sharing-api";

const SEARCH = 'input[aria-label="Add a person by name or email"]';
const LEVEL = 'button[aria-label^="Who can open the link"]';
const COPY = ".sharing-copy-button";
type Call = { method: string; path: string };
const savesLink = ({ method, path }: Call) => method === "PUT" && path.endsWith("/main-sharing");
const savesViewers = ({ method, path }: Call) => method === "PUT" && path.endsWith("/sharing");
const readsLink = ({ method, path }: Call) => method === "GET" && path.endsWith("/main-sharing");
const viewerAccess = { choice: "inherit", inherited: "view", effective: "view", source: "installation" } as const;
const asksPasscode = { panel: { audience: "passcode" }, main: { policy: { audience: "passcode", comments: true }, passcode: "demo" } } as const;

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
    await page.evaluateOnNewDocument(() => {
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => { Object.assign(window, { copied: text }); } } });
    });
  });
  const start = async (search = "") => {
    await page.goto(screen.origin + search);
    await page.click("#share");
  };
  const open = async (search = "") => { await start(search); await page.waitForSelector(LEVEL); };
  const button = (name: string) => page.locator(`::-p-aria([name="${name}"][role="button"])`);
  const item = (name: string, role: string) => page.locator(`::-p-aria([name="${name}"][role="${role}"])`);
  const shows = (wanted: string) => page.waitForFunction(value => document.body.textContent!.includes(value), {}, wanted);
  const text = () => page.$eval('[role="dialog"]', node => (node as HTMLElement).innerText);
  const title = () => page.$eval(".ds-dialog-title", node => node.textContent);
  const level = () => page.$eval(LEVEL, node => node.textContent);
  const levelIs = (name: string) => page.waitForFunction((selector, wanted) => document.querySelector(selector)?.textContent === wanted, {}, LEVEL, name);
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent);
  const focusOn = (name: string) => page.waitForFunction(wanted => (document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent) === wanted, {}, name);
  const refresh = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
  /** Opens a menu and picks a line of it. The menu has to be gone, so that it can't take the keyboard later. */
  const pick = async (trigger: string, name: string) => {
    await page.locator(trigger).click();
    const line = await page.waitForFunction(wanted => [...document.querySelectorAll('[role^="menuitem"]')].find(node => node.textContent!.startsWith(wanted)) as HTMLElement | undefined, {}, name);
    await (line as ElementHandle<HTMLElement>).click();
    await page.waitForSelector('[role="menu"]', { hidden: true });
  };
  const choose = (name: string) => pick(LEVEL, name);

  it("leaves direct and inherited roles alone on Enter in people search", async () => {
    await open();
    await page.type(SEARCH, "Ben");
    await page.waitForSelector('.unified-result button[aria-label="Access for Ben Cole"]');
    await page.keyboard.press("Enter");
    expect(await page.$eval(SEARCH, input => [input.value, input.readOnly])).toEqual(["Ben", false]);
    api.setup({ panel: { bindings: [] } });
    await page.locator(SEARCH).fill("Cleo");
    await shows("Manages the workspace · full access");
    await page.keyboard.press("Enter");
    expect(await page.$eval(SEARCH, input => [input.value, input.readOnly])).toEqual(["Cleo", false]);
    await page.locator(SEARCH).fill("Ada");
    await page.waitForFunction(() => document.querySelector(".unified-result")?.textContent?.includes("Owner"));
    await page.keyboard.press("Enter");
    expect(api.writes()).toEqual([]);
  });

  it("says that the link lets someone edit who is listed with less, and only then", async () => {
    api.setup({ panel: { bindings: [binding(PEOPLE[1], "viewer"), binding(PEOPLE[2], "viewer")] }, main: { viewerAccess } });
    await open();
    expect(await text()).not.toContain("because the link");
    await item("Edit", "radio").click();
    await button("Allow editing").click();
    await shows("Ben Cole can also edit, because the link lets them.");
    await page.type(SEARCH, "Dana");
    await button("Add Dana Evans").click();
    await shows("Ben Cole and others on the list can also edit, because the link lets them.");
    await choose("Private");
    await button("Change access").click();
    await levelIs("Private");
    expect(await text()).not.toContain("because the link");
  });

  it.each([[375, 760], [874, 402]])("fits %i by %i with text twice as large", async (width, height) => {
    await page.setViewport({ width, height, isMobile: true, hasTouch: true });
    await (await page.createCDPSession()).send("Page.setFontSizes", { fontSizes: { standard: 32 } });
    await open();
    const [sideways, body, end] = await page.$eval('[role="dialog"]', dialog => {
      const box = dialog.querySelector(".ds-dialog-head + div")!;
      return [box.scrollWidth - box.clientWidth, box.clientHeight, dialog.querySelector(".ds-dialog-foot")!.getBoundingClientRect().bottom - dialog.getBoundingClientRect().bottom];
    });
    expect(sideways).toBe(0);
    expect(body).toBeGreaterThan(100);
    expect(end).toBeLessThanOrEqual(0);
  });

  it("adds View on Enter when the workspace link is the only access", async () => {
    await open();
    await page.type(SEARCH, "Dana");
    await shows("views via link");
    await page.keyboard.press("Enter");
    await shows("Dana Evans can now view.");
    // The grant may be someone else's, so only its own menu can take it away.
    expect(await page.$$eval(".ds-toast button", nodes => nodes.filter(node => node.textContent === "Undo").length)).toBe(0);
    expect(api.writes().map(call => call.body)).toMatchObject([{ subject: { id: "dana" }, roleId: "viewer" }]);
    await page.waitForSelector('button[aria-label="Access for Dana Evans"]');
  });

  it("changes, removes and gives back one role, also of someone who was found", async () => {
    await open();
    await pick('button[aria-label="Access for Ben Cole"]', "Can comment");
    await shows("Ben Cole can now comment. The link stays as it is.");
    await page.type(SEARCH, "ben");
    await pick('.unified-result button[aria-label="Access for Ben Cole"]', "Remove");
    await shows("Ben Cole is removed. The link still lets them view.");
    await page.waitForSelector('button[aria-label="Add Ben Cole"]');
    await page.locator('::-p-aria(Undo[role="button"])').filter(node => node.closest(".ds-toast")!.textContent!.includes("is removed")).click();
    await shows("Undone. It is shared as before.");
    expect(api.writes().map(call => [call.method, call.body!.roleId])).toEqual([["PATCH", "commenter"], ["DELETE", undefined], ["POST", "commenter"]]);
  });

  it("repeats a refused role change on Try again, and reads the list again after a conflict", async () => {
    await open();
    const saves = ({ method }: Call) => method === "PATCH";
    api.refuse(500, saves);
    await pick('button[aria-label="Access for Ben Cole"]', "Can view");
    await shows("Could not update Ben Cole.");
    await button("Try again").click();
    await shows("Ben Cole can now view.");
    expect(api.writes().map(call => call.body!.roleId)).toEqual(["viewer", "viewer"]);
    api.refuse(409, saves);
    await pick('button[aria-label="Access for Ben Cole"]', "Can edit");
    await shows("Access changed elsewhere or could not be loaded.");
    expect(await page.$(".unified-members")).toBeNull();
    await button("Try again").click();
    await page.waitForSelector('button[aria-label="Access for Ben Cole"]');
    expect(api.writes()).toHaveLength(3);
  });

  it("loads the page of people that failed on Try again", async () => {
    const row = (index: number) => binding({ id: `p${index}`, name: `Person ${index}`, email: null, avatarUrl: null }, "viewer");
    api.setup({ panel: { bindings: [1, 2, 3, 4, 5].map(row) } });
    await open();
    api.refuse(503, ({ query }) => query.has("cursor"));
    await button("Load more").click();
    await button("Try again").click();
    await page.waitForSelector('button[aria-label="Access for Person 5"]');
  });

  it("keeps the pages of a long list after a change", async () => {
    const row = (index: number) => binding({ id: `p${index}`, name: `Person ${index}`, email: null, avatarUrl: null }, "viewer");
    api.setup({ panel: { bindings: [1, 2, 3, 4, 5].map(row) } });
    await open();
    await button("Load more").click();
    await pick('button[aria-label="Access for Person 5"]', "Can edit");
    await page.waitForFunction(() => document.querySelector('button[aria-label="Access for Person 5"]')?.textContent === "Can edit");
  });

  it("keeps confirmed access and an open question during a refresh, without letting it through", async () => {
    await open();
    await choose("Private");
    await shows("Now: Members of this workspace. After: Private.");
    const read = api.hold(readsLink);
    await refresh();
    await read.arrived;
    try {
      expect(await title()).toBe("Make “Pricing and plans” private?");
      expect(await page.$eval("footer button:last-of-type", node => node.matches(":disabled"))).toBe(true);
    } finally { read.release(); }
    await page.waitForSelector("footer button:last-of-type:not(:disabled)");
    await button("Cancel").click();
    expect(await level()).toBe("Members of this workspace");
    const again = api.hold(readsLink);
    await refresh();
    await again.arrived;
    expect(await level()).toBe("Members of this workspace");
    again.release();
    expect(api.writes()).toEqual([]);
  });

  it("drops a question once the access changed elsewhere", async () => {
    await open();
    await choose("Private");
    api.setup({ main: { policy: { audience: "login", comments: true }, revision: 7 } });
    await refresh();
    await levelIs("Signed-in users");
    expect(await title()).toBe("Share “Pricing and plans”");
    await choose("Private");
    api.setup({ main: { revision: 8 } });
    await button("Change access").click();
    await shows("Access changed elsewhere or could not be loaded.");
    expect(await page.$(LEVEL)).toBeNull();
    expect(api.writes()).toHaveLength(1);
  });

  it("names the artifact as it is called now, and says when it is gone", async () => {
    await open();
    await choose("Private");
    api.rename("Plans for 2027");
    await button("Change access").click();
    await levelIs("Private");
    await expect.poll(title).toBe("Share “Plans for 2027”");
    api.rename(null);
    await refresh();
    await shows("This artifact is no longer available.");
    expect(await page.$("::-p-text(Try again)")).toBeNull();
  });

  it("never copies a known passcode link alone during or after a failed refresh", async () => {
    api.setup(asksPasscode);
    await open();
    const disabled = () => page.$eval(COPY, node => node.matches(":disabled"));
    expect(await disabled()).toBe(false);
    const read = api.hold(readsLink);
    await refresh();
    await read.arrived;
    try {
      expect.soft(await disabled()).toBe(true);
      api.refuse(500, readsLink);
      await refresh();
      await shows("Access changed elsewhere or could not be loaded.");
      expect(await disabled()).toBe(true);
    } finally { read.release(); }
  });

  it("shows no access level after a failed refresh until the server has answered again", async () => {
    await open();
    api.refuse(500, readsLink);
    await refresh();
    await shows("Access changed elsewhere or could not be loaded.");
    const read = api.hold(readsLink);
    await button("Try again").click();
    await read.arrived;
    await shows("Loading…");
    expect(await text()).not.toContain("Members of this workspace");
    read.release();
    await page.waitForSelector(LEVEL);
  });

  // React's strict mode mounts twice, so the first list is read twice.
  it.each([["/sharing", 2], ["/main-sharing", 1]] as const)("copies the address without guessing access while %s loads or fails", async (end, times) => {
    api.setup(asksPasscode);
    const reads = ({ method, path }: Call) => method === "GET" && path.endsWith(end);
    const held = Array.from({ length: times }, () => api.hold(reads));
    await start();
    await Promise.all(held.map(read => read.arrived));
    const guesses = /passcode|Private|Members of|Signed-in|Anyone/;
    expect(await text()).not.toMatch(guesses);
    api.refuse(500, reads);
    await refresh();
    await shows("Access changed elsewhere or could not be loaded.");
    for (const read of held) read.release();
    expect(await text()).not.toMatch(guesses);
    await button("Copy link").click();
    await shows("Link copied. If it asks for a passcode, send that too.");
    expect(await page.evaluate(() => (window as unknown as { copied: string }).copied)).toBe(`${screen.origin}/s/demo`);
    await button("Try again").click();
    await levelIs("People with the passcode");
    await button("Copy link and passcode").click();
    await shows("Copied the link and the passcode.");
    expect(await page.evaluate(() => (window as unknown as { copied: string }).copied)).toBe(`${screen.origin}/s/demo\nPasscode: demo`);
    expect(api.writes()).toEqual([]);
  });

  it("asks in place, changes nothing before the answer and gives the keyboard back", async () => {
    api.setup({ main: { viewerAccess } });
    await open();
    for (const [go, heading, origin] of [
      [() => choose("Anyone with the link"), "Let anyone with the link view “Pricing and plans”?", "Who can open the link: Members of this workspace"],
      [() => item("Edit", "radio").click(), "Let members of this workspace edit “Pricing and plans”?", "View"],
      [() => button("Stop all sharing").click(), "Stop all sharing?", null],
    ] as const) {
      await go();
      await shows(heading);
      expect(await page.$$eval('[role="dialog"], [role="alertdialog"], [role="menu"]', nodes => nodes.length)).toBe(1);
      await focusOn("Cancel");
      await page.keyboard.press("Escape");
      await shows("Share “Pricing and plans”");
      if (origin) await focusOn(origin);
    }
    expect(api.writes()).toEqual([]);
  });

  it("lets someone edit through the link only after a yes", async () => {
    api.setup({ main: { viewerAccess } });
    await open();
    await item("Edit", "radio").click();
    await button("Allow editing").click();
    await page.waitForSelector('[role="radio"][aria-label="Edit"][aria-checked="true"]');
    await focusOn("Edit");
    await item("View", "radio").click();
    await button("Stop editing by link").click();
    await page.waitForSelector('[role="radio"][aria-label="View"][aria-checked="true"]');
    expect(api.writes().map(call => call.body)).toEqual([{ viewerAccess: "edit", expectedRevision: 1 }, { viewerAccess: "view", expectedRevision: 2 }]);
  });

  const restore = async () => {
    await page.locator("summary").click();
    await button("Restore default sharing").click();
    await shows("Restore default sharing?");
  };
  const yes = () => page.locator("footer button:last-of-type:not(:disabled)").click();
  const follow = { policy: { audience: "tenant", comments: true }, source: "folder", sourceId: "f1", sourceName: "Launch" } as const;
  it.each([
    ["editing", () => item("Edit", "radio").click(), { revision: 2, policy: { audience: "public", comments: true } }],
    ["following", restore, { follow: { ...follow, policy: { audience: "public", comments: true } } }],
  ] as const)("changes nothing when access changed elsewhere while its question was open (%s)", async (_, go, change) => {
    api.setup({ main: { viewerAccess, follow } });
    await open();
    await go();
    await focusOn("Cancel");
    api.setup({ main: change });
    await yes();
    await shows("Access changed elsewhere or could not be loaded.");
    expect(api.writes()).toHaveLength(1);
    expect(api.main()).toMatchObject({ source: "manual", viewerAccess: { effective: "view" } });
  });

  it.each([
    ["editing", () => item("Edit", "radio").click()],
    ["following", restore],
  ] as const)("says that nothing changed when it can't ask what the server compares, and tries again (%s)", async (_, go) => {
    api.setup({ main: { viewerAccess, follow } });
    await open();
    api.refuse(504, ({ path }) => path === "/api/v1/instance");
    await go();
    await yes();
    await shows("Could not save the change. Access is as before.");
    expect(await page.evaluate(() => document.body.textContent)).not.toContain("may have been saved");
    expect(api.writes()).toEqual([]);
    await button("Try again").click();
    await shows("Share “Pricing and plans”");
    expect(api.writes()).toHaveLength(1);
  });

  it("still changes both on a server that doesn't compare", async () => {
    api.setup({ main: { viewerAccess, follow }, oldServer: true });
    await open();
    await item("Edit", "radio").click();
    await button("Allow editing").click();
    await page.waitForSelector('[role="radio"][aria-label="Edit"][aria-checked="true"]');
    await restore();
    await yes();
    await shows("Share “Pricing and plans”");
    expect(api.writes().map(call => call.body)).toEqual([{ viewerAccess: "edit" }, { action: "follow", expectedRevision: 2 }]);
  });

  it.each([
    ["audience", () => choose("Private"), savesLink, { action: "custom", policy: { audience: "private", comments: true } }],
    ["editing", () => item("Edit", "radio").click(), savesViewers, { viewerAccess: "edit" }],
    ["stop", () => button("Stop all sharing").click(), savesLink, { action: "stop" }],
  ] as const)("repeats a refused change on Try again, and not after Cancel (%s)", async (_, go, saves, body) => {
    api.setup({ main: { viewerAccess } });
    await open();
    for (const answer of ["Cancel", "Try again"]) {
      api.refuse(503, saves);
      await go();
      await page.locator("footer button:last-of-type:not(:disabled)").click();
      await shows("Could not save the change. Access is as before.");
      const sent = api.writes().length;
      await button(answer).click();
      await shows("Share “Pricing and plans”");
      await page.waitForFunction(() => document.querySelector('.ds-dialog [aria-busy="false"].grid'));
      expect(api.writes()).toHaveLength(answer === "Cancel" ? sent : sent + 1);
      if (answer === "Cancel") expect(await level()).toBe("Members of this workspace");
    }
    expect(api.writes().map(call => call.body)).toMatchObject([body, body, body]);
  });

  it.each([
    ["link", async () => { await choose("Private"); await button("Change access").click(); }, savesLink],
    ["role", () => pick('button[aria-label="Access for Ben Cole"]', "Can view"), ({ method }: Call) => method === "PATCH"],
  ] as const)("says what is unknown and reads the access again when the server never answers (%s)", async (_, change, saves) => {
    await page.evaluateOnNewDocument(() => { AbortSignal.timeout = () => { const cut = new AbortController(); setTimeout(() => cut.abort(), 300); return cut.signal; }; });
    await open();
    const save = api.hold(saves), read = api.hold(readsLink);
    await change();
    await save.arrived;
    await read.arrived;
    try {
      await shows("No answer from the server. The change may have been saved, so check who has access now.");
      await shows("Loading…");
      expect(await text()).not.toMatch(/Members of this|Access is as before|Could not update/);
      expect(await page.$eval('button[aria-label="Close"]', node => node.matches(":disabled"))).toBe(false);
    } finally { save.release(); read.release(); }
    await page.waitForSelector(LEVEL);
    expect(await title()).toBe("Share “Pricing and plans”");
  });

  it("shows the present level in its place, also when it can't be chosen again", async () => {
    api.setup({ main: { organization: { name: "Sample Workspace", canSelect: false } } });
    await open();
    await page.click(LEVEL);
    await page.waitForSelector('[role="menuitemradio"]');
    const rows = await page.$$eval('[role="menuitemradio"]', nodes => nodes.map(node => [node.querySelector("span.grid")!.firstChild!.textContent, node.ariaChecked, node.ariaDisabled]));
    expect(rows.map(([name]) => name)).toEqual(["Private", "Members of this workspace", "Signed-in users", "People with the passcode", "Anyone with the link"]);
    expect(rows[1]).toEqual(["Members of this workspace", "true", null]);
  });

  it("does not call an artifact private to the list while everyone is on it", async () => {
    const everyone = { ...binding(PEOPLE[1], "viewer"), subject: { type: "everyone" as const }, person: null };
    api.setup({ panel: { audience: "private", bindings: [everyone] }, main: { policy: { audience: "private", comments: true } } });
    await open();
    expect(await text()).toContain("Anyone can still open it, because the list of people includes everyone.");
    expect(await text()).not.toContain("Only the owner and people");
    // Everyone is on a part of the list that isn't loaded yet.
    const people = PEOPLE.slice(1, 4).map(person => binding(person, "viewer"));
    api.setup({ panel: { audience: "passcode", bindings: [...people, everyone] }, main: { policy: { audience: "passcode", comments: true } } });
    await open();
    expect(await text()).toContain("If the list of people includes everyone, anyone can still open it.");
  });

  it("keeps saying what was copied when a passcode arrives later", async () => {
    await open();
    await button("Copy link").click();
    await shows("Link copied");
    api.setup(asksPasscode);
    await refresh();
    await levelIs("People with the passcode");
    expect(await page.$eval(".unified-footer-status", node => node.textContent)).toBe("Link copied");
  });

  it("shows the link for copying by hand when the browser refuses the clipboard", async () => {
    await open();
    await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error("no")); });
    await button("Copy link").click();
    await shows("Could not copy. Select the address below and copy it.");
    expect(await page.$eval('input[aria-label="Artifact link"]', node => (node as HTMLInputElement).value)).toBe(`${screen.origin}/s/demo`);
  });

  it("locks every control while a change is saved and shows no old level before the new one", async () => {
    await open();
    const saving = api.hold(savesLink), read = api.hold(readsLink);
    await choose("Private");
    await button("Change access").click();
    await saving.arrived;
    expect(await page.$$eval("footer button, header button", nodes => nodes.map(node => node.matches(":disabled")))).toEqual([true, true, true]);
    await page.keyboard.press("Escape");
    expect(await title()).toBe("Make “Pricing and plans” private?");
    saving.release();
    await read.arrived;
    expect(await text()).toContain("After: Private.");
    read.release();
    await levelIs("Private");
    await focusOn("Who can open the link: Private");
    expect(api.writes()).toHaveLength(1);
  });

  it("makes a new passcode after asking once", async () => {
    api.setup(asksPasscode);
    await open();
    await button("New passcode").click();
    await shows("The old passcode stops working.");
    await button("Make new passcode").click();
    await shows("code-1");
    expect(await text()).not.toContain("demo");
    expect(await page.$('[role="radio"]')).toBeNull();
    expect(api.writes().map(call => call.body)).toEqual([{ action: "reset-passcode", expectedRevision: 1 }]);
  });

  it("stops all sharing after naming who loses access now", async () => {
    await open();
    api.setup({ panel: { bindings: [binding(PEOPLE[1], "editor"), binding(PEOPLE[3], "viewer")] } });
    await button("Stop all sharing").click();
    await shows("They lose access: Members of this workspace, Ben Cole, and Dana Evans. 1 separate link stops working for good.");
    await page.locator("footer button:last-of-type:not(:disabled)").click();
    await levelIs("Private");
    expect(await text()).toContain("Comments are off.");
    expect(await text()).not.toMatch(/Ben Cole|separate link|Stop all sharing/);
  });

  it("says where access comes from, and offers the default again only after a change", async () => {
    api.setup({ main: { source: "folder", sourceName: "Launch" } });
    await open();
    expect(await text()).toContain("This access comes from the collection “Launch”. A change here applies to this artifact only.");
    expect(await text()).toContain("1 separate link also opens this artifact. “Stop all sharing” ends it too.");
    expect(await text()).not.toContain("More settings");
    await choose("Private");
    await button("Change access").click();
    await levelIs("Private");
    await page.locator("summary").click();
    await button("Restore default sharing").click();
    await shows("It also appears in the public list. People and groups on the list keep their access. Comments are on.");
    await button("Restore default sharing").click();
    await levelIs("Anyone with the link");
    expect(await text()).toContain("The public list shows it too.");
    expect(await text()).not.toContain("More settings");
  });

  it("offers no change to people who may not make one", async () => {
    api.setup({ panel: { viewerId: "ben", canManageSharing: false, canManageMembers: false, canManageAdmins: false } });
    await start();
    await shows("Only Ada Berg and people who can edit or manage it");
    expect(await text()).toContain("Members of this workspace");
    expect(await page.$$(`${SEARCH}, ${LEVEL}, [role="radio"], summary`)).toEqual([]);
    expect(api.calls.filter(readsLink)).toEqual([]);
  });

  it("shows a workspace administrator without a role what anybody else sees", async () => {
    // The server says this about somebody who could change it with a reason, and none was sent.
    api.setup({ panel: { viewerId: "cleo", requiresManagementReason: true } });
    await start();
    await shows("Only Ada Berg and people who can edit or manage it");
    expect(await page.$$(`${SEARCH}, ${LEVEL}, [role="radio"], summary, input[aria-label*="eason"]`)).toEqual([]);
    expect(api.calls.filter(readsLink)).toEqual([]);
  });

  it.each([["", "Share"], ["/?filtered", "Yours"]])("returns the keyboard to the button, or to the heading once the button is gone (%s)", async (search, name) => {
    await open(search);
    await choose("Private");
    await button("Change access").click();
    await levelIs("Private");
    await button("Close").click();
    await page.waitForSelector('[role="dialog"]', { hidden: true });
    await page.waitForFunction(() => document.activeElement !== document.body, { timeout: 1500 }).catch(() => {});
    expect(await focused()).toBe(name);
  });
});
