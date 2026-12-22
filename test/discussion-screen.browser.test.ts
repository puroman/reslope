import type { Page } from "puppeteer-core";
import { beforeEach, describe, expect, it } from "vitest";
import { discussionBrowser } from "./fixtures/discussion-browser";

const isList = ({ path, method }: { path: string; method: string }) => method === "GET" && path.endsWith("/comments/aggregate");

describe.skipIf(!process.env.E2E_CHROME)("Discussion list and thread in the browser", () => {
  const { api, page: current, open, comeBack, rows, text, press, focused, showsRow, painted, photograph } = discussionBrowser();
  let page: Page;
  beforeEach(() => { page = current(); });

  it("fills the list by itself once a failed first load recovers", async () => {
    api.add("u-ben", "Tighten the introduction");
    api.refuse(503, isList);
    await open();
    await page.waitForSelector(".comment-panel .comment-error");
    await comeBack();
    await showsRow("Tighten the introduction");
    expect(await page.$(".comment-panel .comment-error")).toBeNull();
    expect(await page.$(".comment-updates")).toBeNull();
  });

  it("keeps the replies a reader asked for when a refresh overlaps them", async () => {
    const id = api.add("u-ben", "Long thread", { replies: Array.from({ length: 7 }, (_, n) => ["u-cleo", `Reply ${n + 1}`] as [string, string]) });
    await open();
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    await page.locator(".thread-tools").click();
    const held = api.hold(({ path, query }) => path.endsWith("/messages") && query.has("cursor"));
    await press("Load more replies");
    await held.arrived;
    const before = api.count(isList);
    await comeBack();
    await page.waitForFunction(() => performance.now() > 0);
    await expect.poll(() => api.count(isList), { timeout: 4000 }).toBeGreaterThan(before);
    held.release();
    await page.waitForFunction(() => document.querySelector(".comment-panel")!.textContent!.includes("Reply 7"));
  });

  it("drops only the discussion that disappears during a refresh", async () => {
    const id = api.add("u-ben", "Goes away", { replies: Array.from({ length: 7 }, (_, n) => ["u-cleo", `Reply ${n + 1}`] as [string, string]) });
    api.add("u-cleo", "Stays here", { minutesAgo: 5 });
    await open();
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    await page.locator(".thread-tools").click();
    await press("Load more replies");
    await page.waitForFunction(() => document.querySelector(".comment-panel")!.textContent!.includes("Reply 7"));
    await page.locator('[aria-label="All comments"]').click();
    await showsRow("Goes away");
    api.refuse(404, ({ path, query }) => path.endsWith("/messages") && query.has("cursor"));
    await comeBack();
    await page.waitForFunction(() => document.querySelectorAll(".comment-summary").length === 1);
    expect(await rows()).toEqual(["Stays here"]);
    expect(await page.$(".comment-panel .comment-error")).toBeNull();
  });

  it("keeps a late version conflict out of the next discussion", async () => {
    const first = api.add("u-ada", "First"), second = api.add("u-ben", "Second");
    api.alter(first, detail => { detail.permissions.canAssociateResult = true; });
    await open();
    await page.locator(`.comment-summary[data-thread-id="${first}"]`).click();
    await page.locator(".thread-tools").click();
    await page.locator(".comment-result summary").click();
    await page.waitForSelector('.comment-result option[value="v1"]');
    const save = api.hold(({ path, method }) => method === "PATCH" && path.endsWith(`/${first}/result`), 409);
    await page.select(".comment-result select", "v1");
    await save.arrived;
    await page.locator('[aria-label="All comments"]').click();
    await page.locator(`.comment-summary[data-thread-id="${second}"]`).click();
    const refused = page.waitForResponse(reply => reply.url().endsWith(`/${first}/result`) && reply.status() === 409);
    save.release();
    await (await refused).buffer();
    await painted();
    expect(await text(".comment-body")).toBe("Second");
    expect(await page.$(".comment-error")).toBeNull();
  });

  it("keeps keyboard focus in the panel when a discussion opens", async () => {
    const id = api.add("u-ben", "Open me from the keyboard");
    await open();
    await showsRow("Open me from the keyboard");
    await page.focus(`.comment-summary[data-thread-id="${id}"]`);
    await page.keyboard.press("Enter");
    await page.waitForSelector(".comment-conversation");
    await painted();
    expect(await focused()).toBe("comment-panel-content");
    await page.locator('[aria-label="All comments"]').click();
    await page.waitForFunction(id => document.activeElement?.getAttribute("data-thread-id") === id, {}, id);
  });

  it("keeps keyboard focus on Load more while the next discussions arrive", async () => {
    for (let n = 1; n <= 12; n++) api.add("u-ben", `Note ${n}`, { minutesAgo: n });
    await open();
    await showsRow("Note 5");
    await page.focus(".comment-more");
    await page.keyboard.press("Enter");
    await showsRow("Note 10");
    await painted();
    expect(await focused()).toContain("comment-more");
    await page.keyboard.press("Enter");
    await showsRow("Note 12");
    expect(await rows()).toHaveLength(12);
  });

  it("asks before deleting where the keyboard is, and returns there", async () => {
    const id = api.add("u-ada", "Remove this note");
    await open();
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    await page.locator(".thread-tools").click();
    await page.locator('summary[aria-label="Message actions"]').click();
    await press("Delete");
    await page.waitForSelector('.comment-delete-confirm[role="alertdialog"]');
    expect(await page.$eval(".comment-delete-confirm", node => node.contains(document.activeElement))).toBe(true);
    await page.keyboard.press("Escape");
    await page.waitForSelector(".comment-delete-confirm", { hidden: true });
    expect(await page.evaluate(() => document.activeElement?.closest(".comment-message-menu") && document.activeElement.textContent)).toBe("Delete");
    expect(await page.$(".comment-conversation")).not.toBeNull();
    await press("Delete");
    await page.locator(".comment-delete-confirm button").click();
    await page.waitForSelector(".comment-deleted");
    expect(await text(".comment-deleted")).toBe("This comment was deleted.");
    await painted();
    expect(await focused()).not.toBe("body");
  });

  it("counts new discussions without moving the list, then shows them on request", async () => {
    api.add("u-ben", "First note", { minutesAgo: 3 });
    await open();
    await showsRow("First note");
    api.add("u-cleo", "Second note");
    await comeBack();
    await page.waitForSelector(".comment-updates");
    expect(await text(".comment-updates")).toBe("1 new discussions");
    expect(await rows()).toEqual(["First note"]);
    await page.locator(".comment-updates").click();
    await showsRow("Second note");
    expect(await rows()).toEqual(["Second note", "First note"]);
  });

  it("drops a search result when a reply beyond the first page no longer matches", async () => {
    api.add("u-ada", "Unrelated discussion");
    const id = api.add("u-ben", "Travel plans", {
      replies: Array.from({ length: 8 }, (_, i) => ["u-cleo", i === 7 ? "By rail" : "By road"] as [string, string]),
    });
    await open();
    await showsRow("Unrelated discussion");
    await page.type(".comment-search", "rail");
    await expect.poll(rows).toEqual(["Travel plans"]);
    expect(api.count(({ path }) => path.endsWith("/messages"))).toBe(0);
    api.rewrite(id, "By sea", 8);
    await comeBack();
    await expect.poll(rows).toEqual([]);
    expect(await page.$eval(".comment-search", field => (field as HTMLInputElement).value)).toBe("rail");
  });

  it("filters, clears the filters and ends a discussion with an undo", async () => {
    const id = api.add("u-ben", "Budget figures", { minutesAgo: 2 });
    api.add("u-cleo", "Chart colours");
    await open();
    await showsRow("Chart colours");
    await page.type(".comment-search", "budget");
    await page.waitForFunction(() => document.querySelectorAll(".comment-summary").length === 1);
    expect(await text(".comment-filter-summary span")).toBe("Search: budget");
    await press("Clear filters");
    await page.waitForFunction(() => document.querySelectorAll(".comment-summary").length === 2);
    expect(await focused()).toBe("Search comments and replies");
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    await press("Resolve thread");
    await page.waitForSelector(".comment-undo");
    await press("Undo");
    await page.waitForSelector(".comment-undo", { hidden: true });
    await page.waitForFunction(() => ![...document.querySelectorAll(".comment-thread-actions button")].some(node => node.textContent?.includes("Reopen")));
  });

  it("stops asking to sign in once the reader is signed in again", async () => {
    await open();
    await page.locator(".comment-add").click();
    await page.waitForSelector(".comment-composer textarea");
    await page.type(".comment-composer textarea", "Written while signed out");
    api.refuse(401, ({ method, path }) => method === "POST" && path.endsWith("/comments"));
    api.refuse(503, ({ path }) => path.endsWith("/comments/permissions"));
    await press("Send");
    await page.waitForSelector(".comment-composer .comment-login");
    await comeBack();
    await page.waitForSelector(".comment-composer .comment-login", { hidden: true });
    expect(await page.$eval(".comment-composer textarea", node => (node as HTMLTextAreaElement).value)).toBe("Written while signed out");
  });

  /** DISCUSSION_SHOTS=<folder> saves every state of the list and the thread, for comparing two builds. */
  it.runIf(process.env.DISCUSSION_SHOTS)("saves screenshots", async () => {
    await photograph(process.env.DISCUSSION_SHOTS!, async (shot, width) => {
      await open();
      if (width === 390) await page.locator('[aria-label="Expand comments"]').click();
      await page.waitForSelector(".comment-empty");
      await shot("empty");
      const mine = api.add("u-ada", "The summary should lead with the result, then the method.", { minutesAgo: 4, quote: "Release checklist",
        replies: [["u-ben", "Agreed. I will move `results.md` up."], ["u-cleo", "See https://example.test/notes for the wording."]] });
      for (let n = 1; n <= 6; n++) api.add(n % 2 ? "u-ben" : "u-cleo", `Review note ${n}: check the figures in section ${n}.`, { minutesAgo: 60 * n, version: n > 4 ? "v1" : "v2" });
      await page.reload();
      await page.waitForSelector(".activity-filter select");
      if (width === 390) await page.locator('[aria-label="Expand comments"]').click();
      await page.waitForSelector(".activity-row");
      await page.select(".activity-filter select", "Comments");
      await page.waitForSelector(".comment-more");
      await shot("list");
      await page.locator('.comment-toolbar [aria-label="Filters"]').click();
      await page.type(".comment-search", "section 2");
      await page.waitForFunction(() => document.querySelectorAll(".comment-summary").length === 1);
      await shot("filtered");
      await press("Clear filters");
      await page.locator('.comment-toolbar [aria-label="Filters"]').click();
      await page.waitForFunction(() => document.querySelectorAll(".comment-summary").length === 5);
      await page.locator(`.comment-summary[data-thread-id="${mine}"]`).click();
      await page.waitForSelector(".comment-conversation");
      await shot("thread");
      await page.locator(".thread-tools").click();
      await page.locator('[aria-label="Add reaction"]').click();
      await page.locator('.comment-emoji-menu [aria-label="🎉"]').click();
      await page.waitForSelector('.comment-reactions [aria-pressed="true"]');
      await page.locator('summary[aria-label="Message actions"]').click();
      await shot("thread-tools");
      await press("Delete");
      await page.waitForSelector(".comment-delete-confirm");
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await shot("thread-delete");
      await page.locator(".comment-delete-confirm button:last-child").click();
      await press("End discussion");
      await page.waitForSelector(".comment-undo");
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await shot("thread-ended");
    });
  }, 120_000);
});
