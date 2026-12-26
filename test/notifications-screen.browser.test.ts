import type { Page } from "puppeteer-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { notificationsApi } from "./fixtures/notifications-api";
import type { Call } from "./fixtures/recorded-api";
import { openScreen } from "./fixtures/screen";

const list = (call: Call) => call.method === "GET" && !call.query.has("badge");
const mark = (call: Call) => call.method === "POST";

describe.skipIf(!process.env.E2E_CHROME)("Notifications in the browser", () => {
  const api = notificationsApi();
  let screen: Awaited<ReturnType<typeof openScreen>>, page: Page;

  beforeAll(async () => { screen = await openScreen("test/fixtures/notifications.tsx", api.handle); }, 60_000);
  afterAll(() => screen?.close());
  beforeEach(async () => {
    api.reset();
    await page?.close();
    page = await screen.browser.newPage();
    page.setDefaultTimeout(15_000);
    await page.setViewport({ width: 1280, height: 900 });
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  });
  const open = async () => {
    await page.goto(screen.origin + "/");
    await page.locator(".notification-bell").click();
  };
  const click = (name: string) => page.locator(`::-p-aria([name="${name}"][role="button"])`).click();
  const filter = (name: string) => page.locator(`::-p-aria([name="${name}"][role="radio"])`).click();
  const idle = () => page.waitForSelector('.notification-list[aria-busy="false"]');
  const rows = () => page.$$eval(".notification-row", list => list.map(row => row.querySelector("a")?.pathname.split("/").at(-1) ?? "hidden"));
  const shows = (...wanted: string[]) => page.waitForFunction(names => JSON.stringify([...document.querySelectorAll(".notification-row")]
    .map(row => row.querySelector("a")?.pathname.split("/").at(-1) ?? "hidden")) === names, {}, JSON.stringify(wanted));

  it("says who wrote what and where, and links to that message", async () => {
    await open();
    await shows("Ada", "Ben", "Cleo", "hidden");
    const text = await page.$$eval(".notification-content, .notification-row > p", list => list.map(row => row.textContent!.replace(/\s+/g, " ")));
    expect(text[0]).toContain("Ada · mentioned you in a commentA reply from AdaQuarterly report · v2 · Main discussion");
    expect(text[1]).toContain("Ben Agent · replied to a discussion you followImage attachmentQuarterly report · v2 · Reviewers");
    expect(text[2]).toContain("Participant · replied to a discussion you followA reply from CleoQuarterly report · v2 · Share discussion");
    expect(text[3]).toBe("You can no longer open this discussion.");
    expect(await page.$eval(".notification-row a", link => link.getAttribute("href"))).toBe("/notifications/Ada?message=message-Ada&notification=Ada");
    expect(await page.$$eval(".notification-row", list => list.map(row => row.querySelector("button")?.textContent ?? null))).toEqual(["Mark read", "Mark read", null, null]);
  });

  it("stays readable on a phone with text twice as large", async () => {
    await page.setViewport({ width: 375, height: 760, isMobile: true, hasTouch: true });
    await (await page.createCDPSession()).send("Page.setFontSizes", { fontSizes: { standard: 32 } });
    await open();
    await shows("Ada", "Ben", "Cleo", "hidden");
    const [row, link] = await page.$eval(".notification-row", node => [node.clientWidth, node.querySelector("a")!.clientWidth]);
    expect(link).toBeGreaterThan(row * 0.6);
  });

  it("marks one notification and drops it from Unread", async () => {
    await open();
    await filter("Unread");
    await shows("Ada", "Ben");
    await page.locator(".notification-read button").click();
    await shows("Ben");
    expect(api.writes().map(call => call.body)).toEqual([{ id: "Ada" }]);
    await click("Mark all read");
    await page.waitForSelector(".notification-empty");
    expect(api.unread()).toEqual([]);
    expect(await page.$eval(".notification-filters button:last-child", button => (button as HTMLButtonElement).disabled)).toBe(true);
  });

  it("marks everything that is shown, also what only a retry brought in", async () => {
    api.refuse(500, list);
    api.refuse(500, list);
    await open();
    await page.waitForSelector("[role=alert]");
    api.arrive("Dana");
    await click("Try again");
    await shows("Dana", "Ada", "Ben", "Cleo", "hidden");
    await click("Mark all read");
    await page.waitForFunction(() => !document.querySelector(".notification-read button"));
    expect(api.unread()).toEqual([]);
  });

  it("leaves a reply unread that came in after the list was loaded", async () => {
    await open();
    await shows("Ada", "Ben", "Cleo", "hidden");
    api.arrive("Dana");
    await click("Mark all read");
    await page.waitForFunction(() => !document.querySelector(".notification-read button"));
    expect(api.unread()).toEqual(["Dana"]);
  });

  it("repeats the page that failed and keeps the ones before it", async () => {
    api.setup({ pageSize: 1 });
    await open();
    await shows("Ada");
    await click("Load more");
    await shows("Ada", "Ben");
    api.refuse(500, list);
    await click("Load more");
    await page.waitForSelector("[role=alert]");
    await click("Try again");
    await shows("Ada", "Ben", "Cleo");
  });

  it("goes on with the first new notification after Load more", async () => {
    api.setup({ pageSize: 1 });
    await open();
    await shows("Ada");
    for (const name of ["Ben", "Cleo"]) {
      await page.focus(".notification-list > button");
      await page.keyboard.press("Enter");
      await page.waitForFunction(name => document.activeElement?.matches(".notification-row") && document.activeElement.querySelector("a")?.pathname.endsWith(name), {}, name);
    }
  });

  it("never shows one filter's notifications under the other", async () => {
    await open();
    await shows("Ada", "Ben", "Cleo", "hidden");
    api.refuse(500, list);
    await filter("Unread");
    await page.waitForSelector("[role=alert]");
    await idle();
    expect(await rows()).toEqual([]);
    await click("Try again");
    await shows("Ada", "Ben");
  });

  it("says that a mark failed, keeps the list and marks on Try again", async () => {
    await open();
    await shows("Ada", "Ben", "Cleo", "hidden");
    api.refuse(500, mark);
    await page.locator(".notification-read button").click();
    await page.waitForSelector("[role=alert]");
    expect(await page.$eval("[role=alert]", node => node.textContent)).toBe("Some notifications may not be marked as read.");
    await shows("Ada", "Ben", "Cleo", "hidden");
    await click("Try again");
    await page.waitForFunction(() => !document.querySelector("[role=alert]"));
    await idle();
    expect(api.unread()).toEqual(["Ben"]);
  });

  it("applies a mark that finishes after the filter was changed", async () => {
    await open();
    await shows("Ada", "Ben", "Cleo", "hidden");
    const held = api.hold(mark);
    await page.locator(".notification-read button").click();
    await held.arrived;
    await filter("Unread");
    await shows("Ada", "Ben");
    held.release();
    await shows("Ben");
  });

  it.each([1280, 390])("opens in a drawer from the bell and gives the focus back at %i px", async width => {
    await page.setViewport({ width, height: 844 });
    await open();
    await shows("Ada", "Ben", "Cleo", "hidden");
    await page.keyboard.press("Escape");
    await page.waitForSelector("[role=dialog]", { hidden: true });
    expect(await page.$eval(".notification-bell", bell => bell === document.activeElement)).toBe(true);
  });

  it("clears the bell although an older check answers after the last one was marked", async () => {
    await page.evaluateOnNewDocument(() => {
      const send = window.fetch, page = window as unknown as { late?: Promise<void>; answered?: boolean };
      window.fetch = async (...call) => {
        const response = await send(...call), { late } = page;
        if (late && String(call[0]).includes("badge")) { page.late = undefined; page.answered = true; await late; }
        return response;
      };
    });
    await open();
    await shows("Ada", "Ben", "Cleo", "hidden");
    await page.evaluate(() => {
      const page = window as unknown as { late?: Promise<void>; deliver?: () => void };
      page.late = new Promise(resolve => { page.deliver = resolve; });
      window.dispatchEvent(new Event("reslope:notifications-read"));
    });
    await page.waitForFunction(() => (window as unknown as { answered?: boolean }).answered);
    await click("Mark all read");
    await page.waitForFunction(() => !document.querySelector(".notification-read button"));
    await page.evaluate(() => { (window as unknown as { deliver: () => void }).deliver(); });
    await page.waitForFunction(() => document.querySelector(".notification-bell")!.getAttribute("aria-label") === "Notifications");
  });
});
