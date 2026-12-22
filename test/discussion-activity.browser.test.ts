import type { Page } from "puppeteer-core";
import { beforeEach, describe, expect, it } from "vitest";
import { discussionBrowser } from "./fixtures/discussion-browser";

type Request = { path: string; method: string };
const asksLikes = ({ path, method }: Request) => method === "GET" && path.endsWith("/likes");
const savesLike = ({ path, method }: Request) => method === "PUT" && path.endsWith("/likes");
const asksVersions = ({ path }: Request) => path.endsWith("/versions");
const heart = ".quick-love";

describe.skipIf(!process.env.E2E_CHROME)("Activity of an artifact in the browser", () => {
  const { api, page: current, visit, arrive, comeBack, focused, painted, hurried, photograph } = discussionBrowser();
  let page: Page;
  beforeEach(async () => {
    page = current();
    await hurried();
  });
  /** Ada looked an hour ago. Since then Ben and Cleo did all kinds of things. */
  function busyHour() {
    api.lookedAt(60);
    api.publish("u-ada", 300); api.publish("u-ben", 200); api.publish("u-ben", 25); api.publish("u-cleo", 20);
    api.like("u-ben", 150); api.like("u-cleo", 10);
    api.add("u-ben", "The chart needs a legend.", { minutesAgo: 90, replies: [["u-ada", "I will add one."]] });
    return api.add("u-ben", "Lead with the result, then the method.", { minutesAgo: 5, quote: "Release checklist" });
  }
  const badge = (count: string) => page.waitForFunction(wanted => (document.querySelector(".indicator-badge")?.textContent ?? "") === wanted, {}, count);
  const lines = () => page.$$eval(".activity-feed section", sections => sections.map(section => [section.querySelector("h3")!.textContent,
    ...[...section.querySelectorAll(".activity-row")].map(row => row.querySelector(":scope > a, :scope > span:not(.activity-avatar)")!.textContent)]));

  it("announces the news in the dot, then only counts them", async () => {
    busyHour();
    await arrive("dot");
    await page.waitForSelector(".indicator-peek[data-show]", { visible: true });
    expect(await page.$eval(".indicator-badge", node => node.textContent)).toBe("4");
    expect(await page.$$eval(".peek-copy", rows => rows.map(row => row.textContent))).toEqual([
      "Ben commentedLead with the result, then the method.", "Cleo liked this", "Cleo published a new version"]);
    expect(await page.$eval(".peek-more", node => node.textContent)).toBe("+1 more");
    await page.waitForSelector(".indicator-peek:not([data-show])", { timeout: 8000 });
    expect(await page.$(".indicator-badge")).not.toBeNull();
  }, 20_000);

  it("lists news first, joins neighbours and keeps the news in place once they were seen", async () => {
    busyHour();
    await visit("&dot");
    await page.waitForSelector(".activity-row[data-new]");
    // The like and the versions were on screen in the list; the message was not opened.
    await badge("1");
    expect(await lines()).toEqual([
      ["New", "Ben#1 Release checklist5mLead with the result, then the method.Version 2", "Cleo liked this", "Versions 3–4"],
      ["Earlier", "Ben1hThe chart needs a legend.Version 2 · 1 reply", "Ben liked this", "Versions 1–2"]]);
    await page.locator('section:first-child ::-p-text(Compare)').click();
    expect(await page.evaluate(() => document.documentElement.dataset.compared)).toBe("v3,v4");
    await page.locator('[aria-label="Close comments"]').click();
    await page.locator('[aria-label="Comments"]').click();
    await page.waitForSelector(".activity-row");
    expect((await lines())[0]).toEqual(["New", "Ben#1 Release checklist5mLead with the result, then the method.Version 2"]);
  });

  it("opens a discussion from its line", async () => {
    const id = busyHour();
    await visit();
    await page.locator(`.activity-row[data-thread-id="${id}"]`).click();
    await page.waitForSelector(".comment-conversation");
  });

  it("keeps the versions in the list when a later check fails", async () => {
    api.publish("u-ben", 25);
    await visit();
    await page.waitForSelector(".activity-row a");
    api.refuse(503, asksVersions);
    const before = api.count(asksVersions);
    await comeBack();
    await expect.poll(() => api.count(asksVersions)).toBeGreaterThan(before);
    await painted();
    expect(await page.$(".activity-row a")).not.toBeNull();
  });

  it("keeps a new like when an older answer arrives after it", async () => {
    await visit();
    await page.waitForSelector(heart + ":enabled");
    const old = api.hold(asksLikes);
    await old.arrived;
    await page.click(heart);
    await page.waitForSelector(heart + '[aria-pressed="true"]');
    const answered = page.waitForResponse(response => asksLikes({ path: new URL(response.url()).pathname, method: response.request().method() }));
    old.release();
    await answered;
    await painted();
    expect(await page.$eval(heart, node => node.getAttribute("aria-pressed"))).toBe("true");
  });

  it("still offers the like when a later check fails", async () => {
    await visit();
    await page.waitForSelector(heart + ":enabled");
    api.refuse(503, asksLikes, 9);
    const before = api.count(asksLikes);
    await expect.poll(() => api.count(asksLikes), { timeout: 4000 }).toBeGreaterThan(before);
    await painted();
    expect(await page.$eval(heart, node => node.getAttribute("aria-label"))).toBe("Like this artifact");
  });

  it("offers a reload instead of the like once access is gone", async () => {
    await visit();
    await page.waitForSelector(heart + ":enabled");
    api.refuse(404, asksLikes);
    await page.waitForSelector(heart + '[aria-label="Reload likes"]');
    await page.click(heart);
    await page.waitForSelector(heart + '[aria-label="Like this artifact"]');
    expect(api.count(savesLike)).toBe(0);
  });

  it("keeps the keyboard on the heart while the like is saved", async () => {
    await visit();
    await page.waitForSelector(heart + ":enabled");
    const saving = api.hold(savesLike);
    await page.focus(heart);
    await page.keyboard.press("Enter");
    await saving.arrived;
    await painted();
    await page.keyboard.press("Enter");
    saving.release();
    await page.waitForSelector(heart + '[aria-pressed="true"]');
    await painted();
    expect(await focused()).toBe("Like this artifact");
    expect(api.count(savesLike)).toBe(1);
  });

  it("says that a like was not saved and lets the reader try again", async () => {
    await visit();
    await page.waitForSelector(heart + ":enabled");
    api.refuse(503, savesLike);
    await page.click(heart);
    await page.waitForSelector("::-p-text(Could not update your like. Try again.)");
    await page.click(heart);
    await page.waitForSelector(heart + '[aria-pressed="true"]');
    await page.waitForFunction(() => !document.body.textContent!.includes("Could not update your like"));
  });

  it.runIf(process.env.ACTIVITY_SHOTS)("saves screenshots", async () => {
    await photograph(process.env.ACTIVITY_SHOTS!, async shot => {
      busyHour();
      await arrive("dot");
      await page.waitForSelector(".indicator-peek[data-show]", { visible: true });
      await shot("dot");
      api.lookedAt(60);
      await visit();
      await page.waitForSelector(".activity-row[data-new]");
      await shot("activity");
      for (const filter of ["Likes", "Versions"]) {
        await page.select(".activity-filter select", filter);
        await shot(filter.toLowerCase());
      }
      await page.waitForSelector(heart + ":enabled");
      await page.click(heart);
      await page.waitForSelector(heart + '[aria-pressed="true"]');
      await page.evaluate(() => (document.activeElement as HTMLElement).blur());
      await page.mouse.move(0, 0);
      await shot("liked");
    });
  }, 120_000);
});
