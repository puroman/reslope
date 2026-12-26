import type { Page } from "puppeteer-core";
import { beforeEach, describe, expect, it } from "vitest";
import { discussionBrowser } from "./fixtures/discussion-browser";

const isList = ({ path, method }: { path: string; method: string }) => method === "GET" && path.endsWith("/comments/aggregate");

describe.skipIf(!process.env.E2E_CHROME)("Discussion list and thread in the browser", () => {
  const { api, page: current, open, visit, comeBack, rows, text, press, send, show, focused, showsRow, painted, photograph } = discussionBrowser();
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

  it.each([[320, 568], [375, 667], [1280, 800]])("keeps every button in reach with text twice as large at %i px", async (width, height) => {
    api.add("u-ben", "Tighten the introduction");
    await page.setViewport({ width, height, hasTouch: width < 400, isMobile: width < 400 });
    await (await page.createCDPSession()).send("Page.setFontSizes", { fontSizes: { standard: 32 } });
    await open();
    await showsRow("Tighten the introduction");
    const covered = () => page.$$eval(".comment-panel-header button, .activity-tools button, .comment-panel-footer button", buttons => buttons.flatMap(button => {
      button.scrollIntoView({ block: "nearest", behavior: "instant" });
      const { x, y, width, height } = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(x + width / 2, y + height / 2)) ? [] : [button.getAttribute("aria-label") ?? button.textContent];
    }));
    await expect.poll(covered).toEqual([]);
    // Something of the list is on the screen, too.
    expect(await page.$eval(".comment-panel-content", list => list.clientHeight)).toBeGreaterThan(200);
    await page.locator(".comment-summary").click();
    await page.waitForSelector(".comment-conversation");
    await expect.poll(covered).toEqual([]);
  });

  it("gives each button over the tabs a finger's room on a phone", async () => {
    api.add("u-ben", "Tighten the introduction");
    await page.setViewport({ width: 320, height: 800, hasTouch: true, isMobile: true });
    await open();
    await showsRow("Tighten the introduction");
    const short = await page.$$eval(".comment-panel-heading button, .activity-tools button", buttons => buttons.filter(button => {
      const { x, y, width, height } = button.getBoundingClientRect(), middle = y + height / 2;
      return ![middle - 21, middle + 21].every(at => button.contains(document.elementFromPoint(x + width / 2, at)));
    }).map(button => button.getAttribute("aria-label")));
    expect(short).toEqual([]);
  });

  it("asks for the list once per Try again", async () => {
    api.refuse(503, isList);
    await open();
    await page.waitForSelector(".comment-panel .comment-error button");
    const before = api.count(isList), held = api.hold(isList);
    await press("Try again");
    await held.arrived;
    await page.waitForSelector(".comment-panel .comment-error button", { hidden: true });
    expect(api.count(isList)).toBe(before + 1);
    held.release();
    await page.waitForSelector(".comment-panel .comment-error", { hidden: true });
  });

  it("keeps the replies a reader asked for when a refresh overlaps them", async () => {
    const id = api.add("u-ben", "Long thread", { replies: Array.from({ length: 7 }, (_, n) => ["u-cleo", `Reply ${n + 1}`] as [string, string]) });
    await open();
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    const held = api.hold(({ path, query }) => path.endsWith("/messages") && query.has("cursor"));
    await press("Load more replies");
    await held.arrived;
    const before = api.count(isList);
    await comeBack();
    await page.waitForFunction(() => performance.now() > 0);
    await expect.poll(() => api.count(isList), { timeout: 4000 }).toBeGreaterThan(before);
    held.release();
    await page.waitForFunction(() => document.querySelector(".comment-conversation")!.textContent!.includes("Reply 7"));
  });

  it("drops only the discussion that disappears during a refresh", async () => {
    const id = api.add("u-ben", "Goes away", { replies: Array.from({ length: 7 }, (_, n) => ["u-cleo", `Reply ${n + 1}`] as [string, string]) });
    api.add("u-cleo", "Stays here", { minutesAgo: 5 });
    await open();
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    await press("Load more replies");
    await page.waitForFunction(() => document.querySelector(".comment-conversation")!.textContent!.includes("Reply 7"));
    await page.locator('[aria-label="All comments"]').click();
    await showsRow("Goes away");
    api.refuse(404, ({ path, query }) => path.endsWith("/messages") && query.has("cursor"));
    await comeBack();
    await page.waitForFunction(() => document.querySelectorAll(".comment-summary").length === 1);
    expect(await rows()).toEqual(["Stays here"]);
    expect(await page.$(".comment-panel .comment-error")).toBeNull();
  });

  it("moves the keyboard into a discussion that opens, and back to its row", async () => {
    const id = api.add("u-ben", "Open me from the keyboard");
    await open();
    await showsRow("Open me from the keyboard");
    await page.focus(`.comment-summary[data-thread-id="${id}"]`);
    await page.keyboard.press("Enter");
    await page.waitForSelector(".comment-conversation");
    await painted();
    expect(await focused()).toContain("thread-scroll");
    await page.keyboard.press("Escape");
    await page.waitForFunction(id => document.activeElement?.getAttribute("data-thread-id") === id, {}, id);
  });

  it("opens a discussion in the panel and returns to the same place in the list", async () => {
    const ids = Array.from({ length: 5 }, (_, n) => api.add("u-ben", `Note ${n + 1}: ${"long ".repeat(60)}`, { minutesAgo: n + 1 }));
    await page.setViewport({ width: 1280, height: 480 });
    await open();
    await page.waitForFunction(() => document.querySelectorAll(".comment-summary").length === 5);
    const scrolled = () => page.$eval(".comment-panel-content", node => node.scrollTop);
    await page.$eval(".comment-panel-content", node => { node.scrollTop = 160; });
    await page.$eval(`.comment-summary[data-thread-id="${ids[3]}"]`, node => { (node as HTMLElement).click(); });
    await page.waitForSelector(".comment-panel .comment-conversation");
    expect(await page.$(".place-card, .comment-summary")).toBeNull();
    await page.locator('[aria-label="All comments"]').click();
    await page.waitForSelector(".comment-summary");
    expect(await scrolled()).toBe(160);
  });

  it("keeps a reply that is being written when its card moves into the panel", async () => {
    const id = api.add("u-ben", "Where are the figures?");
    await open();
    await showsRow("Where are the figures?");
    await page.locator('[aria-label="Close comments"]').click();
    await page.evaluate(id => { window.location.hash = `comment=${id}`; }, id);
    await page.keyboard.press("n");
    const reply = '.comment-composer[data-kind="reply"] textarea';
    await page.waitForSelector(".place-card " + reply);
    await page.type(".place-card " + reply, "In section two");
    await page.locator('[aria-label="Open in the panel"]').click();
    await page.waitForSelector(".comment-panel " + reply);
    await page.waitForSelector(".place-card", { hidden: true });
    expect(await page.$eval(reply, node => (node as HTMLTextAreaElement).value)).toBe("In section two");
  });

  it("goes on with the first new discussion after Load more", async () => {
    for (let n = 1; n <= 12; n++) api.add("u-ben", `Note ${n}`, { minutesAgo: n });
    await open();
    await showsRow("Note 5");
    await page.focus(".comment-more");
    await page.keyboard.press("Enter");
    await showsRow("Note 10");
    const at = () => page.evaluate(() => document.activeElement?.querySelector(".comment-summary-body")?.textContent);
    const [, ...later] = [await rows(), "Note 6", "Note 11"];
    await expect.poll(at).toBe(later[0]);
    await page.focus(".comment-more");
    await page.keyboard.press("Enter");
    await showsRow("Note 12");
    await expect.poll(at).toBe(later[1]);
    expect(await rows()).toHaveLength(12);
  });

  it("goes on with the first new reply after Load more replies, and stays with whoever has moved on", async () => {
    const id = api.add("u-ben", "Long thread", { replies: Array.from({ length: 12 }, (_, n) => ["u-cleo", `Reply ${n + 1}`] as [string, string]) });
    await open();
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    const more = async (meanwhile?: string) => {
      const before = await page.$$eval("[data-message-id]", list => list.length), held = api.hold(({ path, query }) => path.endsWith("/messages") && query.has("cursor"));
      await page.focus(".comment-text-button");
      await page.keyboard.press("Enter");
      await held.arrived;
      if (meanwhile) await page.focus(meanwhile);
      held.release();
      await page.waitForFunction(count => document.querySelectorAll("[data-message-id]").length > count, {}, before);
      await painted();
      return page.evaluate(count => [...document.querySelectorAll("[data-message-id]")].indexOf(document.activeElement!) - count, before);
    };
    expect(await more()).toBe(0);
    expect(await more('.comment-panel [aria-label="All comments"]')).toBeLessThan(0);
    expect(await focused()).toBe("All comments");
  });

  it("says why nobody can write here, by what this reader may do", async () => {
    const hint = () => page.waitForSelector(".comment-closed").then(node => node!.evaluate(({ textContent }) => textContent));
    api.add("u-ben", "Where are the figures?");
    api.allow({ canCreate: false });
    await open();
    expect(await hint()).toBe("New comments are off here.");
    await open("&share");
    expect(await hint()).toBe("Comments are off for this link.");
    expect(await page.$(".comment-start, .comment-composer")).toBeNull();
  });

  it("tells once that the comments are closed to this account, and not to a guest", async () => {
    const closed = { canRead: false, canCreate: false, canReply: false }, notice = ".comment-notice";
    api.allow(closed);
    await visit();
    await page.waitForSelector(notice);
    expect(await text(notice)).toBe("The comments on this page are not open to your account.");
    await visit();
    await page.waitForNetworkIdle({ idleTime: 200 });
    expect(await page.$(notice)).toBeNull();
    await page.evaluate(() => localStorage.clear());
    api.become("");
    await visit("&guest");
    await page.waitForNetworkIdle({ idleTime: 200 });
    expect(await page.$(notice)).toBeNull();
  });

  it("shortens a long name and keeps the time, in a message, in the list and in Activity", async () => {
    const id = api.add("u-ben", "Where are the figures?", { minutesAgo: 120, replies: [["u-cleo", "In section two"]] });
    api.rename("u-ben", "Bartholomew Featherstonehaugh-Cholmondeley of the Northern Field Office");
    await open();
    const inside = (selector: string, time: string) => page.$eval(selector, (row, time) => {
      const own = row.getBoundingClientRect(), { left, right, width } = row.querySelector(time)!.getBoundingClientRect(), name = row.querySelector("b")!;
      return { cut: name.scrollWidth > name.clientWidth, time: width > 0 && left >= own.left && right <= own.right, lines: Math.round(name.getBoundingClientRect().height / 20) };
    }, time);
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    await page.waitForSelector(".comment-conversation time");
    expect(await inside(".comment-author", "time")).toEqual({ cut: true, time: true, lines: 1 });
    await page.locator('[aria-label="All comments"]').click();
    await page.waitForSelector(".comment-summary time");
    expect(await inside(".comment-summary", "time")).toEqual({ cut: true, time: true, lines: 1 });
    await show("Activity");
    await page.waitForSelector(`.activity-row[data-thread-id="${id}"]`);
    expect(await inside(`.activity-row[data-thread-id="${id}"]`, "time")).toEqual({ cut: true, time: true, lines: 1 });
  });

  it("shows whole columns of emoji in the app's own colors, and says while they load", async () => {
    const id = api.add("u-ben", "Where are the figures?");
    await open();
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    await page.locator(".comment-reaction-picker").click();
    const height = () => page.$eval(".comment-emoji-menu", node => Math.round(node.getBoundingClientRect().height));
    // The set is part of this page's bundle and arrives at once, so the page itself notes the height of the wait.
    await page.$eval(".comment-emoji-menu", menu => new MutationObserver(() => {
      if (menu.querySelector('[role="status"]')) document.body.dataset.waiting ??= String(Math.round(menu.getBoundingClientRect().height));
    }).observe(menu, { childList: true, subtree: true }));
    await page.locator('[aria-label="More emoji"]').click();
    await page.waitForSelector(".epr-emoji-category .epr-emoji");
    expect(await page.$('.comment-emoji-menu [role="status"]')).toBeNull();
    expect(String(await height())).toBe(await page.$eval("body", body => body.dataset.waiting));
    const { cut, ring, own } = await page.$eval(".epr-main", root => {
      const { right } = root.querySelector(".epr-body")!.getBoundingClientRect(), probe = document.createElement("i");
      const color = (value: string) => { probe.style.color = value; root.append(probe); return getComputedStyle(probe).color; };
      return { cut: [...root.querySelectorAll(".epr-emoji-category .epr-emoji")].filter(node => node.getBoundingClientRect().right > right).length,
        ring: color("var(--epr-highlight-color)"), own: color("var(--ring)") };
    });
    expect(cut).toBe(0);
    expect(ring).toBe(own);
  });

  it.each(["access", "comment"])("keeps the keyboard in the panel when the %s goes during the search for an emoji", async lost => {
    const id = api.add("u-ben", "Where are the figures?");
    await open();
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    await page.locator(".comment-reaction-picker").click();
    await page.locator('[aria-label="More emoji"]').click();
    await page.waitForSelector(".epr-emoji-category .epr-emoji");
    await page.focus(".comment-emoji-menu input");
    if (lost === "access") api.refuse(404, ({ path }) => path.endsWith("/comments/permissions"), 100);
    else api.remove(id);
    await comeBack();
    await page.waitForSelector(".comment-conversation", { hidden: true });
    await expect.poll(() => page.evaluate(() => document.activeElement!.matches(".comment-panel-content")), { timeout: 3000 }).toBe(true);
  });

  it("asks before deleting where the keyboard is, and returns there", async () => {
    const id = api.add("u-ada", "Remove this note");
    await open();
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    await page.locator('[aria-label="Message actions"]').click();
    await page.locator('[role="menuitem"]::-p-text(Delete)').click();
    await page.waitForSelector('[role="menu"]', { hidden: true });
    await page.waitForSelector('.comment-delete-confirm[role="alertdialog"]');
    expect(await page.$eval(".comment-delete-confirm", node => node.contains(document.activeElement))).toBe(true);
    await page.keyboard.press("Escape");
    await page.waitForSelector(".comment-delete-confirm", { hidden: true });
    expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Message actions");
    expect(await page.$(".comment-conversation")).not.toBeNull();
    await page.keyboard.press("Enter");
    await page.locator('[role="menuitem"]::-p-text(Delete)').click();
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
    expect(await text(".comment-updates")).toBe("1 new comment");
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
    await page.locator('[aria-label="Search"]').click();
    await page.type(".comment-search", "rail");
    await expect.poll(rows).toEqual(["Travel plans"]);
    expect(api.count(({ path }) => path.endsWith("/messages"))).toBe(0);
    api.rewrite(id, "By sea", 8);
    await comeBack();
    await expect.poll(rows).toEqual([]);
    expect(await page.$eval(".comment-search", field => (field as HTMLInputElement).value)).toBe("rail");
  });

  it("filters by words and by answers, and offers the answers only when there are some", async () => {
    api.add("u-ben", "Budget figures", { minutesAgo: 2 });
    const answered = api.add("u-cleo", "Chart colours");
    await open();
    await showsRow("Budget figures");
    expect(await page.$(".comment-chips")).toBeNull();
    api.alter(answered, detail => { Object.assign(detail.thread, { resultVersionId: "v2", resultVersionNumber: 2 }); });
    await comeBack();
    await page.waitForSelector(".comment-chips ::-p-text(Answered)");
    await page.locator('[aria-label="Search"]').click();
    await page.type(".comment-search", "budget");
    await expect.poll(rows).toEqual(["Budget figures"]);
    await page.locator('[aria-label="Close search"]').click();
    await expect.poll(rows).toHaveLength(2);
    await page.locator(".comment-chips ::-p-text(Answered)").click();
    await expect.poll(rows).toEqual(["Chart colours"]);
    expect(await text(".comment-summary-answer")).toBe("Answered in version 2");
    await page.locator(".comment-chips ::-p-text(Answered)").click();
    await expect.poll(rows).toHaveLength(2);
  });

  it("offers the answers while resolved comments that are not loaded may have one", async () => {
    for (let n = 0; n < 6; n++) {
      const id = api.add("u-ben", `Done ${n}`, { minutesAgo: n });
      if (n === 5) api.alter(id, detail => { Object.assign(detail.thread, { resultVersionId: "v2", resultVersionNumber: 2, resultAssociation: { userId: "u-ada", at: 1, actorKind: "agent" } }); });
      api.resolve(id, "u-ben");
    }
    await open();
    await page.locator(".comment-tabs ::-p-text(Resolved)").click();
    await expect.poll(rows).toHaveLength(5);
    await page.locator(".comment-chips ::-p-text(Answered)").click();
    await expect.poll(rows).toEqual(["Done 5"]);
    await page.locator(".comment-summary").click();
    await page.waitForSelector(".comment-resolved");
    expect(await text(".comment-resolved")).toContain("Answered in version 2 · Agent");
  });

  it("does not offer answers for resolved comments because more open ones wait", async () => {
    for (let n = 0; n < 6; n++) api.add("u-ben", `Open ${n}`, { minutesAgo: n });
    await open();
    await expect.poll(rows).toHaveLength(5);
    const resolved = api.hold(({ query }) => query.get("status") === "resolved");
    await page.locator(".comment-tabs ::-p-text(Resolved)").click();
    await resolved.arrived;
    await painted();
    expect(await page.$(".comment-chips")).toBeNull();
    resolved.release();
    await page.waitForSelector(".comment-empty");
    expect(await page.$(".comment-chips")).toBeNull();
  });

  it("keeps the menu of the list to order, place, pins and reading marks", async () => {
    api.add("u-ben", "Budget figures", { minutesAgo: 2 });
    await open();
    await showsRow("Budget figures");
    await page.locator('[aria-label="List options"]').click();
    await page.waitForSelector(".comment-list-menu");
    expect(await page.$$eval(".comment-list-menu :is(label, button)", nodes => nodes.map(node => node.firstChild!.nodeType === 3 ? node.firstChild!.textContent : node.textContent)))
      .toEqual(["Sort order", "Panel position", "Show pins on the page"]);
  });

  it("keeps the totals while the list is filtered, and says how many match", async () => {
    api.add("u-ben", "Budget figures", { minutesAgo: 2 });
    api.add("u-cleo", "Chart colours");
    await open();
    await showsRow("Budget figures");
    await page.locator('[aria-label="Search"]').click();
    await page.type(".comment-search", "nowhere");
    await page.waitForSelector(".comment-empty");
    expect(await text(".comment-matching")).toBe("0 of 2");
    expect(await text(".comment-tabs button:first-child")).toBe("Open2");
    expect(await text('[aria-label="Comments"][aria-expanded]')).toBe("2");
  });

  it("walks through comments that the list has not loaded", async () => {
    for (let n = 1; n <= 7; n++) api.add("u-ben", `Note ${n}`, { minutesAgo: n });
    await open();
    await showsRow("Note 5");
    await page.locator(".comment-summary").click();
    await page.waitForFunction(() => document.querySelector(".thread-count")?.textContent === "1 of 7");
    for (let n = 1; n < 7; n++) {
      await page.keyboard.press("n");
      await page.waitForFunction(n => document.querySelector(".comment-conversation .comment-body")?.textContent === `Note ${n}`, {}, n + 1);
    }
  });

  it("says who resolved a comment first", async () => {
    const id = api.add("u-cleo", "Chart colours");
    await open();
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    await page.waitForSelector(".comment-conversation");
    api.resolve(id, "u-ben");
    await press("Resolve");
    await page.waitForSelector('.comment-notice[data-success="true"]');
    expect(await text('.comment-notice[data-success="true"]')).toBe("Already resolved by Ben");
    expect(await page.$(".comment-error, .comment-notice-action")).toBeNull();
  });

  it("marks news that is no comment on its own tab", async () => {
    api.add("u-ada", "Chart colours", { minutesAgo: 60 });
    api.lookedAt(30);
    api.publish("u-ben", 5);
    await open();
    await showsRow("Chart colours");
    await page.waitForSelector('.comment-tabs button:last-child [aria-label="New"]');
    expect(await page.$('[aria-label="Comments"][aria-expanded] [aria-label="Unread"]')).toBeNull();
  });

  it("resolves a discussion, goes on with the next one and undoes it", async () => {
    const first = api.add("u-ben", "Budget figures"), second = api.add("u-cleo", "Chart colours", { minutesAgo: 2 });
    const opened = () => page.evaluate(() => new URLSearchParams(window.location.hash.slice(1)).get("comment"));
    await open();
    await page.locator(`.comment-summary[data-thread-id="${first}"]`).click();
    await page.waitForSelector(".comment-conversation");
    expect(await text(".thread-count")).toBe("1 of 2");
    await press("Resolve");
    await page.waitForSelector(".comment-notice-action");
    await expect.poll(opened).toBe(second);
    expect(await text(".comment-conversation .comment-body")).toBe("Chart colours");
    await page.click(".comment-notice-action");
    await expect.poll(opened).toBe(first);
    await page.locator('[aria-label="All comments"]').click();
    await showsRow("Budget figures");
    expect(await text(".comment-tabs button:first-child")).toBe("Open2");
  });

  it("works through the comments with the keyboard alone", async () => {
    api.add("u-ben", "Budget figures"); api.add("u-cleo", "Chart colours", { minutesAgo: 2 });
    const reading = (body: string) => page.waitForFunction(body => document.querySelector(".comment-conversation .comment-body")?.textContent === body, {}, body);
    await open();
    await showsRow("Chart colours");
    await page.keyboard.press("n");
    await reading("Budget figures");
    await page.keyboard.press("n");
    await reading("Chart colours");
    await page.keyboard.press("p");
    await reading("Budget figures");
    await page.keyboard.press("r");
    await page.keyboard.type("Never encrypt");
    expect(await page.$eval('.comment-composer[data-kind="reply"] textarea', field => (field as HTMLTextAreaElement).value)).toBe("Never encrypt");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".comment-conversation", { hidden: true });
    await page.keyboard.press("n");
    await reading("Budget figures");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".comment-conversation", { hidden: true });
    await page.keyboard.press("Escape");
    await page.waitForSelector(".comment-panel", { hidden: true });
  });

  it("resolves from the list without opening the discussion, and lists it under Resolved", async () => {
    api.add("u-ben", "Budget figures");
    await open();
    await showsRow("Budget figures");
    await page.locator('[aria-label="Resolve comment by Ben"]').click();
    await page.waitForSelector(".comment-empty");
    expect(await page.$(".comment-conversation")).toBeNull();
    await show("Resolved");
    await showsRow("Budget figures");
  });

  it("takes back Undo when the comment was opened again another way", async () => {
    const id = api.add("u-ben", "Budget figures");
    await open();
    await showsRow("Budget figures");
    await page.locator('[aria-label="Resolve comment by Ben"]').click();
    await page.waitForSelector(".comment-notice-action");
    await show("Resolved");
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    await page.waitForSelector(".comment-conversation");
    await press("Reopen");
    await page.waitForSelector(".comment-notice-action", { hidden: true });
  });

  it("keeps the keyboard in the list after a row is resolved: on the next row, or on the list after the last", async () => {
    api.add("u-ben", "Budget figures"); api.add("u-cleo", "Chart colours", { minutesAgo: 2 });
    await open();
    await showsRow("Chart colours");
    const resolve = async (name: string) => { await page.focus(`[aria-label="Resolve comment by ${name}"]`); await page.keyboard.press("Enter"); };
    await resolve("Ben");
    await page.waitForFunction(() => document.activeElement?.textContent?.includes("Chart colours") && document.activeElement.matches(".comment-summary"));
    await resolve("Cleo");
    await page.waitForFunction(() => document.activeElement?.matches(".comment-panel-content"));
  });

  it("returns the keyboard to the search button when the search closes", async () => {
    api.add("u-ben", "Budget figures");
    await open();
    for (const close of [() => page.keyboard.press("Escape"), () => page.locator('[aria-label="Close search"]').click()]) {
      await page.locator('[aria-label="Search"]').click();
      await page.waitForSelector(".comment-search:focus");
      await close();
      await page.waitForSelector(".comment-search", { hidden: true });
      expect(await focused()).toBe("Search");
    }
  });

  describe("Back", () => {
    const back = () => page.evaluate(() => { window.history.back(); });
    const steps = () => page.evaluate(() => window.history.length);
    const hash = () => page.evaluate(() => window.location.hash);
    const gone = () => page.waitForFunction(() => window.location.href === "about:blank");
    const away = (selector: string) => page.waitForSelector(selector, { hidden: true });
    const row = (id: string) => page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    const inHistory = () => page.evaluate(() => (window.history.state as { commentStep?: { open: boolean } } | null)?.commentStep?.open ?? null);

    it("closes the comment, whichever was read last, and leaves the next time", async () => {
      const first = api.add("u-ben", "Budget figures"), second = api.add("u-cleo", "Chart colours", { minutesAgo: 2 });
      await open();
      const before = await steps();
      await row(first);
      await page.waitForSelector(".comment-conversation");
      await page.locator('[aria-label="Next comment"]').click();
      await expect.poll(hash).toBe(`#comment=${second}`);
      expect(await steps()).toBe(before + 1);
      await back();
      await page.waitForSelector(".comment-summary");
      expect([await hash(), await page.$(".comment-conversation")]).toEqual(["", null]);
      await back();
      await gone();
    });

    it("leaves at once after a button closed the comment, and opens it again with a new step", async () => {
      const id = api.add("u-ben", "Budget figures");
      await open();
      for (let n = 0; n < 2; n++) {
        await row(id);
        await page.waitForSelector(".comment-conversation");
        await expect.poll(inHistory).toBe(true);
        await page.locator('[aria-label="All comments"]').click();
        await away(".comment-conversation");
        await expect.poll(inHistory).toBe(false);
      }
      await back();
      await gone();
    });

    it("closes the sheet on a phone together with the comment in it", async () => {
      const id = api.add("u-ben", "Budget figures");
      await page.setViewport({ width: 390, height: 844 });
      await open();
      await row(id);
      await page.waitForSelector(".comment-conversation");
      await back();
      await away(".activity-panel");
      await back();
      await gone();
    });
  });

  it("copies a request for an agent that names the picked comments", async () => {
    const first = api.add("u-ben", "Budget figures"), done = api.add("u-cleo", "Chart colours", { minutesAgo: 2 });
    for (const id of [first, done]) api.alter(id, detail => { detail.permissions.canAssociateResult = true; });
    api.alter(done, detail => { Object.assign(detail.thread, { resultVersionId: "v2", resultVersionNumber: 2 }); });
    await page.evaluateOnNewDocument(() => {
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => { document.documentElement.dataset.copied = text; } } });
    });
    await open();
    await page.locator(".agent-handoff").click();
    await page.locator("::-p-text(Copy request for 1 comment)").click();
    await page.waitForFunction(() => document.documentElement.dataset.copied);
    const copied = await page.evaluate(() => document.documentElement.dataset.copied!);
    expect(copied).toContain(`- ${first}\n`);
    expect(copied).not.toContain(done);
    expect(copied).not.toContain("Budget figures");
  });

  it("stops asking to sign in once the reader is signed in again", async () => {
    await open();
    await page.locator(".comment-start").click();
    await page.waitForSelector(".comment-composer[data-active] textarea");
    await page.type(".comment-composer textarea", "Written while signed out");
    api.refuse(401, ({ method, path }) => method === "POST" && path.endsWith("/comments"));
    api.refuse(503, ({ path }) => path.endsWith("/comments/permissions"));
    // Coming back asks again only once the failed question about the reader's rights has ended.
    const failed = page.waitForResponse(response => response.status() === 503);
    await send();
    await page.waitForSelector(".comment-composer .comment-login");
    await (await failed).text();
    await painted();
    await comeBack();
    await page.waitForSelector(".comment-composer .comment-login", { hidden: true });
    expect(await page.$eval(".comment-composer textarea", node => (node as HTMLTextAreaElement).value)).toBe("Written while signed out");
  });

  /** DISCUSSION_SHOTS=<folder> saves every state of the list and the thread, for comparing two builds. */
  it.runIf(process.env.DISCUSSION_SHOTS)("saves screenshots", async () => {
    await photograph(process.env.DISCUSSION_SHOTS!, async (shot, width) => {
      const phone = width === 390;
      await open();
      await page.waitForSelector(".comment-empty");
      await shot("empty");
      const mine = api.add("u-ada", "The summary should lead with the result, then the method.", { minutesAgo: 4, quote: "Release checklist",
        replies: [["u-ben", "Agreed. I will move `results.md` up."], ["u-cleo", "See https://example.test/notes for the wording."]] });
      for (let n = 1; n <= 6; n++) api.add(n % 2 ? "u-ben" : "u-cleo", `Review note ${n}: check the figures in section ${n}.`, { minutesAgo: 60 * n, version: n > 4 ? "v1" : "v2" });
      await page.reload();
      await page.waitForSelector(".comment-more");
      if (phone) await page.locator('.activity-grabber').click();
      await shot("list");
      await page.locator('[aria-label="Search"]').click();
      await page.type(".comment-search", "section 2");
      await page.waitForFunction(() => document.querySelectorAll(".comment-summary").length === 1);
      await shot("filtered");
      await page.locator('[aria-label="Close search"]').click();
      await page.waitForFunction(() => document.querySelectorAll(".comment-summary").length === 5);
      await page.locator(`.comment-summary[data-thread-id="${mine}"]`).click();
      await page.waitForSelector(".comment-conversation");
      await shot("thread");
      await page.locator('[aria-label="Add reaction"]').click();
      await page.locator('.comment-emoji-menu [aria-label="🎉"]').click();
      await page.waitForSelector('.comment-reactions [aria-pressed="true"]');
      await page.locator('[aria-label="Message actions"]').click();
      await shot("message-menu");
      await page.locator('[role="menuitem"]::-p-text(Delete)').click();
      await page.waitForSelector(".comment-delete-confirm");
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await shot("thread-delete");
      await page.locator(".comment-delete-confirm button:last-child").click();
      await press("Resolve");
      await page.waitForSelector(".comment-notice-action");
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await shot("resolved");
    });
  }, 120_000);
});
