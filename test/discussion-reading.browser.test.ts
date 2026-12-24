import type { Page } from "puppeteer-core";
import { beforeEach, describe, expect, it } from "vitest";
import { discussionBrowser } from "./fixtures/discussion-browser";

type Request = { path: string; method: string };
const marksRead = ({ path, method }: Request) => method === "POST" && path.endsWith("/unread");
const marked = ({ body }: { body?: { messageIds?: string[]; through?: number } }) => body?.messageIds ?? [];
const rest = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const guestKey = 'reslope:comment-read:["/api/v1/artifacts/demo/comments","aggregate","main","guest"]';

describe.skipIf(!process.env.E2E_CHROME)("Reading discussions in the browser", () => {
  const { api, now, page: current, visit, comeBack, hurried, photograph } = discussionBrowser();
  let page: Page;
  beforeEach(async () => {
    page = current();
    await hurried();
  });
  const options = () => page.locator('[aria-label="List options"]').click();
  const badge = (count: string) => page.waitForFunction(wanted => (document.querySelector(".indicator-badge")?.textContent ?? "") === wanted, {}, count);
  const marks = () => api.log.filter(marksRead);
  /** One discussion of Ben with this many replies by Cleo, all of them new. */
  function talk(replies: number, body = "Please check the numbers.") {
    api.lookedAt(60);
    return api.add("u-ben", body, { minutesAgo: 30, replies: Array.from({ length: replies }, (_, n) => ["u-cleo", `Reply ${n + 1}`] as [string, string]) });
  }

  it("marks no message while only the list is open", async () => {
    talk(1);
    await visit("&dot");
    await badge("2");
    await rest(2500);
    expect(marks()).toEqual([]);
    expect(await page.$(".comment-row[data-unread]")).not.toBeNull();
  }, 15_000);

  it("marks the messages of an opened discussion in one request, and never again", async () => {
    const id = talk(3);
    await visit("&dot");
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    await badge("");
    await comeBack();
    await rest(2000);
    expect(marks().map(exchange => marked(exchange).length)).toEqual([4]);
  }, 15_000);

  it("leaves a message unread that is out of sight, until the reader scrolls to it", async () => {
    const id = talk(1, "A long story. ".repeat(400));
    await visit("&dot");
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    await badge("1");
    await rest(1500);
    expect(marks().flatMap(marked)).toHaveLength(1);
    await page.$eval(".thread-scroll", box => { box.scrollTop = box.scrollHeight; });
    await badge("");
  }, 15_000);

  it("keeps an unseen older message unread when a newer one was seen", async () => {
    const older = talk(0), newer = api.add("u-cleo", "One more thing", { minutesAgo: 5 });
    await visit("&dot");
    await page.locator(`.comment-summary[data-thread-id="${newer}"]`).click();
    await badge("1");
    await page.locator('[aria-label="Close comment"]').click();
    await page.waitForSelector(".comment-row[data-unread]");
    expect(await page.$$eval(".comment-row[data-unread] > .comment-summary", rows => rows.map(row => row.getAttribute("data-thread-id")))).toEqual([older]);
    await page.locator('.comment-chips ::-p-text(Unread)').click();
    await page.waitForFunction(() => document.querySelectorAll(".comment-summary").length === 1);
    expect(await page.$eval(".comment-summary", row => row.getAttribute("data-thread-id"))).toBe(older);
  }, 15_000);

  it("marks Load more replies only while this discussion has unread messages beyond the loaded page", async () => {
    const id = talk(5);
    for (let n = 0; n < 5; n++) api.reply(id, "u-ada", "My reply");
    talk(0, "Another unread discussion");
    await visit("&dot");
    await badge("7");
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    const more = ".comment-conversation .comment-text-button";
    await page.waitForSelector(more);
    expect(await page.$(`${more} .ds-dot[aria-label="Unread"]`)).not.toBeNull();
    await page.locator(more).click();
    await page.waitForFunction(() => document.querySelectorAll(".comment-message").length === 10);
    expect(await page.$eval(more, button => button.textContent)).toBe("Load more replies");
    expect(await page.$(`${more} .ds-dot`)).toBeNull();
  });

  it("keeps a discussion under Unread while replies wait behind Load more replies", async () => {
    const id = talk(6);
    await visit("&dot");
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    // The first page holds the comment and four replies.
    await page.$eval(".thread-scroll", box => { box.scrollTop = box.scrollHeight; });
    await rest(1500);
    await page.$eval(".thread-scroll", box => { box.scrollTop = 0; });
    await badge("2");
    await page.locator('[aria-label="Close comment"]').click();
    await page.locator('.comment-chips ::-p-text(Unread)').click();
    await page.waitForFunction(() => document.querySelectorAll(".comment-row[data-unread]").length === 1);
    await page.locator(".comment-summary").click();
    await page.locator("::-p-text(Load more replies)").click();
    await page.waitForFunction(() => document.querySelectorAll(".comment-message").length === 7);
    await page.$eval(".thread-scroll", box => { box.scrollTop = box.scrollHeight; });
    await badge("");
  }, 20_000);

  it("shows no preview of the news over the open panel, nor again after it closes", async () => {
    talk(0);
    await visit("&dot");
    await badge("1");
    expect(await page.$(".indicator-peek[data-show]")).toBeNull();
    await page.locator('[aria-label="Close comments"]').click();
    await rest(300);
    expect(await page.$(".indicator-peek[data-show]")).toBeNull();
  });

  it("fetches a picture when the reader reaches its reply and returns focus after preview", async () => {
    const id = api.add("u-ben", "Figures", { replies: Array.from({ length: 4 }, (_, i) =>
      ["u-cleo", i === 3 ? "Final diagram" : "Details for the report. ".repeat(60)] as [string, string]) });
    api.illustrate(id);
    api.illustrate(id, 4);
    const pictures = () => api.count(({ path }) => path.includes("/attachments/"));
    await visit();
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    await page.waitForSelector(".comment-image-preview");
    expect(pictures()).toBe(1);
    await page.$$eval(".comment-image-slot", slots => slots.at(-1)!.scrollIntoView());
    await page.waitForFunction(() => document.querySelectorAll(".comment-image-preview").length === 2);
    expect(pictures()).toBe(2);
    const last = (await page.$$(".comment-image-preview"))[1];
    await last.click();
    await page.waitForSelector(".comment-image-dialog[open]");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".comment-image-dialog[open]", { hidden: true });
    expect(await last.evaluate(button => button === document.activeElement)).toBe(true);
  });

  it("leaves a reply unread that arrives behind the open image preview", async () => {
    api.lookedAt(60);
    const id = api.add("u-ada", "See the chart", { minutesAgo: 5 });
    api.illustrate(id);
    await visit("&dot");
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    await page.locator(".comment-image-preview").click();
    await page.waitForSelector(".comment-image-dialog[open]");
    api.reply(id, "u-ben", "Looks good");
    await comeBack();
    await badge("1");
    await rest(2500);
    expect(marks()).toEqual([]);
    await page.click('[aria-label="Close image preview"]');
    await badge("");
  }, 15_000);

  it("leaves a reply unread behind the reply box of the smallest phone panel", async () => {
    await page.setViewport({ width: 390, height: 844 });
    api.lookedAt(60);
    const id = api.add("u-ada", "Mine", { minutesAgo: 5 });
    await visit("&dot");
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    await page.waitForSelector(".comment-conversation");
    await page.locator('.comment-composer[data-kind="reply"] textarea').fill("One\nTwo\nThree\nFour\nFive");
    await rest(600);
    const { x, y } = await page.$eval(".activity-grabber", node => node.getBoundingClientRect().toJSON());
    await page.mouse.move(x + 90, y + 10);
    await page.mouse.down();
    await page.mouse.move(x + 90, y + 100);
    await page.mouse.up();
    await page.waitForSelector('[data-detent="mini"]');
    api.reply(id, "u-ben", "Fine");
    await comeBack();
    await badge("1");
    await rest(2500);
    expect(marks()).toEqual([]);
    await page.click('[aria-label="Expand comments"]');
    await badge("");
  }, 15_000);

  it("marks a discussion that was read and left before the first answer about unread messages", async () => {
    const id = talk(0), first = api.hold(({ path, method }) => method === "GET" && path.endsWith("/unread"));
    await visit("&dot");
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    await page.waitForSelector(".comment-conversation");
    await rest(1200);
    await page.locator('[aria-label="Close comment"]').click();
    await page.waitForSelector(".comment-summary");
    first.release();
    await expect.poll(() => marks().map(exchange => marked(exchange).length), { timeout: 4000 }).toEqual([1]);
    await badge("");
  }, 15_000);

  it("marks nothing in a tab in the background", async () => {
    const id = talk(0);
    await visit("&dot");
    await page.waitForSelector(".comment-row[data-unread]");
    await page.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); });
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    await rest(2500);
    expect(marks()).toEqual([]);
    await page.evaluate(() => { Reflect.deleteProperty(document, "hidden"); document.dispatchEvent(new Event("visibilitychange")); });
    await badge("");
  }, 15_000);

  it("names its account in a mark, so another one that signed in meanwhile does not get it", async () => {
    const id = talk(0);
    await visit("&dot");
    await page.waitForSelector(".comment-row[data-unread]");
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    await page.waitForSelector(".comment-conversation");
    api.become("u-cleo");
    await expect.poll(() => marks().length, { timeout: 5000 }).toBeGreaterThan(0);
    expect(marks().map(({ body }) => (body as { readerId?: string }).readerId)).toEqual(marks().map(() => "u-ada"));
  }, 15_000);

  it("tries a mark that failed again only with a later check", async () => {
    const id = talk(0);
    await visit("&dot");
    await page.waitForSelector(".comment-row[data-unread]");
    api.refuse(503, marksRead);
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    await expect.poll(() => marks().length, { timeout: 5000 }).toBe(1);
    await rest(2500);
    expect(marks()).toHaveLength(1);
    await badge("1");
    await comeBack();
    await badge("");
    expect(marks()).toHaveLength(2);
  }, 15_000);

  it("marks everything at once on request", async () => {
    talk(6);
    api.like("u-cleo", 40);
    await visit("&dot");
    await options();
    await page.locator("::-p-text(Mark all read)").click();
    await badge("");
    expect(marks()).toHaveLength(1);
  });

  it("remembers in the browser which messages a guest has seen", async () => {
    api.become("");
    api.add("u-ben", "Older", { minutesAgo: 30 });
    const newer = api.add("u-ben", "Newer", { minutesAgo: 5 });
    await page.evaluateOnNewDocument((key, since) => { localStorage.getItem(key) ?? localStorage.setItem(key, JSON.stringify({ version: 1, since, seen: [] })); }, guestKey, now - 3_600_000);
    await visit("&guest&dot");
    await page.locator(`.comment-summary[data-thread-id="${newer}"]`).click();
    await badge("1");
    await visit("&guest&dot");
    await badge("1");
    expect(marks()).toEqual([]);
  });

  it("marks a message once when another server's clock is ahead", async () => {
    const id = api.add("u-ben", "From the near future", { minutesAgo: -5 });
    await visit("&dot");
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    await badge("");
    await rest(2000);
    expect(marks()).toHaveLength(1);
  }, 15_000);

  it("marks nothing twice with 1200 replies from the future that the discussion does not show yet", async () => {
    const id = talk(0);
    await visit("&dot");
    await page.waitForSelector(".comment-row[data-unread]");
    api.replyAhead(id, "u-cleo", 1200);
    await comeBack();
    await badge("9+");
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    await rest(3000);
    const ids = marks().flatMap(marked);
    expect(ids.length).toBe(new Set(ids).size);
    expect(marks().length).toBeLessThanOrEqual(2);
  }, 15_000);

  it("moves a guest on whose first thousand messages were already seen", async () => {
    api.become("");
    api.add("u-ben", "Long thread", { minutesAgo: 60, replies: Array.from({ length: 1000 }, (_, n) => ["u-cleo", `Reply ${n + 1}`] as [string, string]) });
    const seen = Array.from({ length: 1000 }, (_, n) => `m${n + 2}`);
    await page.evaluateOnNewDocument((key, value) => { localStorage.setItem(key, value); }, guestKey, JSON.stringify({ version: 1, since: now - 7_200_000, seen }));
    await visit("&guest&dot");
    await page.waitForFunction((key, since) => JSON.parse(localStorage.getItem(key)!).since > since, {}, guestKey, now - 7_200_000);
    // One reply did not fit into the first answer.
    await comeBack();
    await badge("1");
    expect(marks()).toEqual([]);
  });

  it.runIf(process.env.READING_SHOTS)("saves screenshots", async () => {
    await photograph(process.env.READING_SHOTS!, async (shot, width) => {
      api.lookedAt(60);
      api.like("u-cleo", 10);
      api.add("u-ben", "The chart needs a legend.", { minutesAgo: 90, replies: [["u-ada", "I will add one."]] });
      const long = api.add("u-ben", "Please check the numbers.", { minutesAgo: 30, replies: Array.from({ length: 6 }, (_, n) => ["u-cleo", `Reply ${n + 1}`] as [string, string]) });
      const newer = api.add("u-cleo", "One more thing", { minutesAgo: 5 });
      await visit("&dot");
      await page.waitForSelector(".comment-row[data-unread]");
      await rest(2500);
      await shot("activity");
      await page.locator(`.comment-summary[data-thread-id="${newer}"]`).click();
      await rest(2500);
      await page.locator(width === 390 ? '[aria-label="All comments"]' : '[aria-label="Close comment"]').click();
      await page.locator(".comment-chips ::-p-text(Unread)").click();
      await rest(500);
      await shot("unread");
      await page.goto("about:blank");
      await visit("&dot");
      await page.locator(`.comment-summary[data-thread-id="${long}"]`).click();
      await rest(500);
      await page.$eval(".thread-scroll", box => { box.scrollTop = box.scrollHeight; });
      await rest(2500);
      await shot("discussion");
    });
  }, 120_000);
});
