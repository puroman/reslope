import type { Page } from "puppeteer-core";
import { beforeEach, describe, expect, it } from "vitest";
import { discussionBrowser } from "./fixtures/discussion-browser";

type Request = { method: string; path: string };
const STORE = 'artifact:comment-drafts:v1:["u-ada","site"]';
const REQUEST = "dc41869c-e1dd-46a2-93e1-7c58217737ae";
const isPost = ({ method, path }: Request) => method === "POST" && /\/(comments|messages)$/.test(path);
const isUpload = ({ method, path }: Request) => method === "POST" && path.endsWith("/attachments");
const heading = (quote: string) => ({ kind: "html", schemaVersion: 1, filePath: "index.html", selector: "h1", quote: { exact: quote }, viewport: { width: 1280, height: 800 } });

describe.skipIf(!process.env.E2E_CHROME)("Composer and drafts in the browser", () => {
  const screen = discussionBrowser();
  const { api, now, page: current, comeBack, text, press, focused, painted, photograph } = screen;
  const open = (query?: string) => screen.open(query);
  const editor = '.comment-composer textarea[aria-label="Comment"]', quick = ".quick-comment-input", saved = ".comment-draft-recovery";
  let page: Page;
  beforeEach(() => { page = current(); });

  const value = (selector = editor) => page.$eval(selector, node => (node as HTMLTextAreaElement).value);
  const typed = (wanted: string, selector = editor) => page.waitForFunction((selector, wanted) =>
    (document.querySelector(selector) as HTMLTextAreaElement | null)?.value === wanted, {}, selector, wanted);
  const closed = () => page.waitForSelector(".comment-composer", { hidden: true });
  const stored = () => page.evaluate(key => Object.values(JSON.parse(sessionStorage.getItem(key) ?? "{}")) as { body: string; requestId: string | null }[], STORE);
  const seed = (drafts: object) => page.evaluateOnNewDocument((key, drafts) => {
    if (!sessionStorage.getItem("seeded")) { sessionStorage.setItem("seeded", "yes"); sessionStorage.setItem(key, drafts); }
  }, STORE, JSON.stringify(drafts));
  const visit = (here: boolean) => page.evaluate(here => (window as unknown as { visit(here: boolean): void }).visit(here), here);
  const pick = (quote: string) => page.evaluate(anchor => (window as unknown as { pick(anchor: object): void }).pick(anchor), heading(quote));
  /** Presses a key while an input method is still composing a word. */
  const composeKey = (selector: string, key: string, ctrlKey = false) => page.$eval(selector, (node, key, ctrlKey) => {
    node.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey, isComposing: true, bubbles: true, cancelable: true }));
  }, key, ctrlKey);
  const sendByKeyboard = async () => { await page.keyboard.down("Control"); await page.keyboard.press("Enter"); await page.keyboard.up("Control"); };
  const openThread = async (id: string) => {
    await page.locator(`.comment-summary[data-thread-id="${id}"]`).click();
    await page.waitForSelector(".comment-conversation");
  };
  const write = async (body: string) => {
    await page.locator(".comment-add").click();
    await page.waitForSelector(editor);
    await page.type(editor, body);
  };
  const editMessage = async (index = 0) => {
    if (await page.$('.thread-tools[aria-expanded="false"]')) await page.locator(".thread-tools").click();
    await page.waitForSelector(".comment-message-menu");
    await page.evaluate(index => {
      const menu = document.querySelectorAll<HTMLDetailsElement>(".comment-message-menu")[index];
      menu.open = true;
      [...menu.querySelectorAll("button")].find(button => button.textContent === "Edit")!.click();
    }, index);
    await page.waitForSelector(".comment-composer");
  };
  const attach = (...names: string[]) => page.$eval('.comment-composer input[type="file"]', (node, names) => {
    const files = new DataTransfer();
    names.forEach(name => files.items.add(new File([new Uint8Array(8)], name, { type: "image/png" })));
    (node as HTMLInputElement).files = files.files;
    node.dispatchEvent(new Event("change", { bubbles: true }));
  }, names);
  const attached = (count: number) => page.waitForFunction(count =>
    document.querySelectorAll(".comment-upload-item").length === count && !document.querySelector(".comment-upload-pending progress"), {}, count);

  it("does not offer a comment again when it was sent while the reader left", async () => {
    const id = api.add("u-ben", "Where are the figures?");
    await open();
    await openThread(id);
    await page.type(quick, "In section two");
    const held = api.hold(isPost);
    await page.click(".quick-send");
    await held.arrived;
    await visit(false);
    held.release();
    await page.waitForFunction(() => !document.querySelector(".comment-workspace"));
    await page.waitForNetworkIdle({ idleTime: 100 });
    expect(await stored()).toEqual([]);
    await visit(true);
    await page.waitForSelector(".comment-summary, .activity-row, .comment-conversation");
    expect(await page.$(".comment-composer")).toBeNull();
    expect(await page.$(saved)).toBeNull();
    expect(api.posted()).toHaveLength(1);
  });

  it("leaves Enter and Escape to an input method that is composing a word", async () => {
    await open();
    await write("Konnichi");
    await composeKey(editor, "Enter", true);
    await composeKey(editor, "Escape");
    await painted();
    expect(await value()).toBe("Konnichi");
    expect(api.posted()).toEqual([]);
    await page.type(editor, "wa @");
    await page.waitForSelector('.comment-mention-menu [role="option"]');
    await composeKey(".comment-mention-menu input", "Enter");
    await painted();
    expect(await page.$(".comment-mention-menu")).not.toBeNull();
    expect(await value()).toBe("Konnichiwa @");
  });

  it("returns the keyboard to the text when sending fails", async () => {
    await open();
    await write("Please check the total");
    api.refuse(503, isPost);
    await sendByKeyboard();
    await page.waitForSelector(".comment-composer .comment-error");
    await painted();
    expect(await focused()).toBe("Comment");
    await page.keyboard.type("s");
    expect(await value()).toBe("Please check the totals");
  });

  it("shows a failed send once, in the composer, and announces it", async () => {
    const id = api.add("u-ben", "Where are the figures?");
    await open();
    await openThread(id);
    await page.type(quick, "In section two");
    api.refuse(503, isPost, 2);
    await page.click(".quick-send");
    const alerts = () => page.$$eval('[role="alert"]', nodes => nodes.map(node => [node.textContent, node.closest(".comment-composer") !== null]));
    const once = [["Could not save or load comments. Try again. Your draft is preserved.", true]];
    await page.waitForSelector(".comment-composer .comment-error");
    expect(await alerts()).toEqual(once);
    // A new element is announced again when the next attempt fails as well.
    const first = await page.$(".comment-composer .comment-error");
    await press("Send");
    await page.waitForFunction(node => !node!.isConnected, {}, first);
    await page.waitForSelector(".comment-composer .comment-error");
    expect(await alerts()).toEqual(once);
    expect(await value()).toBe("In section two");
    await press("Send");
    await closed();
    expect(await alerts()).toEqual([]);
  });

  it("leaves Add comment free on a phone and still offers replies", async () => {
    const id = api.add("u-ben", "Where are the figures?");
    await page.setViewport({ width: 390, height: 844 });
    await open("&select");
    await page.locator('[aria-label="Expand comments"]').click();
    await page.waitForSelector(".comment-add");
    await painted();
    expect(await page.$(quick)).toBeNull();
    expect(await page.$eval(".comment-add", node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    })).toBe(true);
    await page.click(".comment-add");
    await page.waitForSelector(".comment-selection");
    await pick("Release checklist");
    await page.waitForSelector(editor);
    await page.type(editor, "Too long");
    await press("Send");
    await closed();
    expect(api.posted()).toMatchObject([{ body: "Too long", anchor: heading("Release checklist") }]);
    await page.locator('[aria-label="All comments"]').click();
    await openThread(id);
    await page.type(quick, "In section two");
    await page.click(".quick-send");
    await page.waitForFunction(() => document.querySelector(".comment-conversation")!.textContent!.includes("In section two"));
  });

  it("keeps the keyboard in the discussion after sending", async () => {
    const id = api.add("u-ben", "Where are the figures?");
    await open();
    await openThread(id);
    await page.type(quick, "In section two");
    await sendByKeyboard();
    await page.waitForFunction(() => document.querySelector(".comment-panel")!.textContent!.includes("In section two"));
    await painted();
    expect(await focused()).toBe("comment-panel-content");
  });

  it("saves no draft for an edit that changed nothing", async () => {
    const id = api.add("u-ada", "Already posted");
    await open();
    await openThread(id);
    await editMessage();
    expect(await value()).toBe("Already posted");
    await page.click('[aria-label="Close composer"]');
    await closed();
    expect(await page.$(saved)).toBeNull();
    expect(await stored()).toEqual([]);
  });

  it("opens another comment for editing as text, not as the preview of the last one", async () => {
    const id = api.add("u-ada", "First comment", { replies: [["u-ada", "Second comment"]] });
    await open();
    await openThread(id);
    await editMessage(0);
    await press("Preview comment style");
    await page.waitForSelector(".comment-body-preview");
    await editMessage(1);
    await typed("Second comment");
    expect(await page.$(".comment-body-preview")).toBeNull();
    expect(await page.$eval(editor, node => node.hidden)).toBe(false);
  });

  it("stops asking to sign in once a comment was accepted, even while the access check fails", async () => {
    await open();
    await write("Signed out for a moment");
    api.refuse(401, isPost);
    // The screen cannot ask who is reading, so only the accepted comment shows that the reader is signed in.
    api.refuse(503, ({ path }) => path.endsWith("/comments/permissions"), 100);
    await press("Send");
    await page.waitForSelector(".comment-composer .comment-login");
    await press("Send");
    await closed();
    await page.locator('[aria-label="All comments"]').click();
    await write("Next");
    expect(await page.$(".comment-composer .comment-login")).toBeNull();
  });

  it("takes the text along when the reader chooses another position", async () => {
    await open("&select");
    await page.locator(".comment-add").click();
    await page.waitForSelector(".comment-selection");
    await pick("Old heading");
    await typed("", quick);
    await page.type(quick, "This title is too long");
    await page.locator('[aria-label="More"]').click();
    await page.locator('[aria-label="Choose another position"]').click();
    await page.waitForSelector(".comment-selection");
    await pick("New heading");
    await typed("This title is too long", `:is(${editor}, ${quick})`);
    expect((await stored()).map(({ body }) => body)).toEqual(["This title is too long"]);
  });

  it("keeps the chosen person in view while the keyboard moves through the list", async () => {
    api.invite(...Array.from({ length: 12 }, (_, n) => `Guest ${n + 1}`));
    await open();
    await write("@");
    await page.waitForSelector('.comment-mention-menu [role="option"]');
    for (let n = 0; n < 14; n++) await page.keyboard.press("ArrowDown");
    await painted();
    expect(await page.$eval('.comment-mention-menu [aria-selected="true"]', node => {
      const row = node.getBoundingClientRect(), menu = node.closest(".comment-mention-menu")!.getBoundingClientRect();
      return [node.textContent!.endsWith("Guest 12"), row.top >= menu.top && row.bottom <= menu.bottom];
    })).toEqual([true, true]);
  });

  it("goes on with an upload when the panel closes around the text", async () => {
    await open();
    await write("See this");
    const held = api.hold(isUpload);
    await attach("one.png");
    await held.arrived;
    await page.click('.reader-header [aria-label="Comments"]');
    await page.waitForSelector(".comment-composer-floating");
    held.release();
    await attached(1);
    await press("Send");
    await closed();
    expect(api.posted()).toMatchObject([{ body: "See this", attachmentIds: [expect.any(String)] }]);
  });

  it("keeps the keyboard in the composer when an image is removed", async () => {
    await open();
    await write("See this");
    await attach("one.png");
    await attached(1);
    await page.focus('.comment-upload-item [aria-label="Remove image"]');
    await page.keyboard.press("Enter");
    await attached(0);
    await painted();
    expect(await focused()).toBe("Attach images");
    await attach("two.png");
    await attached(1);
    // Whoever goes straight back to the text keeps the keyboard there.
    await page.evaluate(() => {
      document.querySelector<HTMLElement>('.comment-upload-item [aria-label="Remove image"]')!.click();
      document.querySelector<HTMLElement>(".comment-composer textarea")!.focus();
    });
    await attached(0);
    await painted();
    expect(await focused()).toBe("Comment");
  });

  it("names the discussion a comment goes to for a screen reader", async () => {
    api.share("Client review");
    await open();
    await write("Hello");
    await page.waitForSelector('::-p-aria([name="Comment in Main discussion"][role="button"])');
  });

  it("keeps a reply that is typed while the list still catches up with the comment before it", async () => {
    await open();
    await page.locator('[aria-label="Close comments"]').click();
    const refresh = api.hold(({ path, method }) => method === "GET" && path.endsWith("/aggregate") && api.posted().length === 1);
    await page.type(quick, "General feedback");
    await page.click(".quick-send");
    await refresh.arrived;
    await page.waitForSelector('.quick-comment textarea[aria-label="Reply"]:enabled');
    await page.type(quick, "Thread reply");
    expect(await page.$eval(quick, field => (field as HTMLTextAreaElement).value)).toBe("Thread reply");
    refresh.release();
    await page.waitForSelector(".quick-send:enabled");
    await page.click(".quick-send");
    await expect.poll(() => api.posted().map(({ body }) => body)).toEqual(["General feedback", "Thread reply"]);
  });

  it("restores drafts stored before this version and resends them under the same request", async () => {
    const id = api.add("u-ben", "Where are the figures?");
    const base = { requestId: REQUEST, scope: { siteId: "site", versionId: "v2", entry: { kind: "main" } } };
    const anchor = { kind: "document", schemaVersion: 1, filePath: "index.html" };
    await seed({
      [`["v2",{"kind":"main"},"reply","${id}",""]`]: { ...base, kind: "reply", threadId: id, body: "Reply from last week", bodyFormat: "lightweight", mentions: [], attachments: [], updatedAt: now - 1000 },
      '["v2",{"kind":"main"},"create","","","4ce7fce83d2b6a28"]': { ...base, kind: "create", anchor, requestId: null, body: "Comment from last week", updatedAt: now - 5000 },
      '["v1",{"kind":"main"},"create","",""]': { ...base, scope: { ...base.scope, versionId: "v1" }, kind: "create", anchor, body: "Without a position in its key", updatedAt: now - 9000 },
      '["v2",{"kind":"main"},"reply","old",""]': { ...base, kind: "reply", threadId: "old", body: "Too old", updatedAt: now - 8 * 86_400_000 },
    });
    await screen.visit();
    await typed("Reply from last week", `:is(${editor}, ${quick})`);
    expect((await stored()).map(({ body }) => body).sort()).toEqual(["Comment from last week", "Reply from last week", "Without a position in its key"]);
    await press("Send");
    await closed();
    expect(api.posted()).toMatchObject([{ body: "Reply from last week", clientRequestId: REQUEST }]);
    expect(await page.$$eval(saved + " a", links => links.map(link => link.textContent))).toEqual(
      expect.arrayContaining(["Resume saved draft: Comment from last week", "Resume saved draft: Without a position in its key"]));
  });

  it("repeats a failed request unchanged, and starts a new one after an edit", async () => {
    await open();
    await write("Total is wrong");
    api.refuse(503, isPost);
    await press("Send");
    await page.waitForSelector(".comment-composer .comment-error");
    await page.reload();
    await typed("Total is wrong");
    api.refuse(503, isPost);
    await press("Send");
    await page.waitForSelector(".comment-composer .comment-error");
    await page.type(editor, "!");
    await press("Send");
    await closed();
    const [first, second, third] = api.posted().map(({ clientRequestId }) => clientRequestId);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
    expect(await stored()).toEqual([]);
  });

  it("sends once when the keyboard and the button are used together", async () => {
    await open();
    await write("Only once");
    const held = api.hold(isPost);
    await page.evaluate(selector => {
      const send = () => document.querySelector(selector)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
      send(); send();
      document.querySelector<HTMLButtonElement>('.comment-composer button[type="submit"]')!.click();
    }, editor);
    await held.arrived;
    held.release();
    await closed();
    expect(api.posted()).toHaveLength(1);
  });

  it("wraps through destinations and returns focus without changing the draft on Escape", async () => {
    const share = api.share("Client review");
    await open();
    await write("For the team");
    const trigger = ".comment-destination [data-trigger]";
    await page.locator(trigger).click();
    const selected = () => page.evaluate(() => document.activeElement?.getAttribute("data-value"));
    expect(await selected()).toBe("main");
    await page.keyboard.press("ArrowUp");
    expect(await selected()).toBe(share);
    await page.keyboard.press("Escape");
    expect(await page.$eval(trigger, node => node === document.activeElement)).toBe(true);
    expect(await value()).toBe("For the team");
  });

  it("keeps a separate draft for each discussion a comment can go to", async () => {
    const share = api.share("Client review");
    await open();
    await write("For the team");
    const goTo = async (id: string) => {
      await page.locator('.comment-destination [data-trigger]').click();
      await page.locator(`.comment-destination-options [data-value="${id}"]`).click();
    };
    await goTo(share);
    await typed("");
    await page.type(editor, "For the client");
    await goTo("main");
    await typed("For the team");
    await goTo(share);
    await typed("For the client");
    await press("Send");
    await closed();
    expect(api.posted()).toMatchObject([{ body: "For the client", scope: { entry: { kind: "share", shareId: share } } }]);
    expect((await stored()).map(({ body }) => body)).toEqual(["For the team"]);
  });

  it("keeps a private reply with its author when another account takes over", async () => {
    const id = api.add("u-ada", "Where should the figures go?");
    await open();
    await openThread(id);
    const author = async () => {
      if (await page.$('.thread-tools[aria-expanded="false"]')) await page.locator(".thread-tools").click();
      return text(".comment-conversation .comment-author b");
    };
    expect(await author()).toContain("(you)");
    await page.type(quick, "My unfinished answer");
    await expect.poll(async () => (await stored()).map(item => item.body)).toContain("My unfinished answer");

    api.become("u-ben");
    await comeBack();
    await page.waitForSelector(".activity-filter select");
    await page.select(".activity-filter select", "Comments");
    await openThread(id);
    expect(await author()).not.toContain("(you)");
    expect(await value(quick)).toBe("");
    expect(await page.$(saved)).toBeNull();
    await page.type(quick, "A different answer");

    api.become("u-ada");
    await comeBack();
    await typed("My unfinished answer", `:is(${quick}, ${editor})`);
    expect(await author()).toContain("(you)");
  });

  it("shows the newer text before an edit replaces it", async () => {
    const id = api.add("u-ada", "First wording");
    await open();
    await openThread(id);
    await editMessage();
    await page.keyboard.press("End");
    await page.keyboard.type(" of mine");
    api.rewrite(id, "Wording from another tab");
    await press("Send");
    await page.waitForSelector(".comment-conflict");
    expect(await text(".comment-conflict blockquote")).toBe("Wording from another tab");
    expect(await value()).toBe("First wording of mine");
    await press("Keep my draft and use this revision");
    await press("Send");
    await closed();
    await page.waitForFunction(() => document.querySelector(".comment-panel")!.textContent!.includes("First wording of mine"));
  });

  it("uploads up to four images, retries a failed one and sends them with the draft", async () => {
    // A browser on a plain HTTP origin may have getRandomValues but no randomUUID.
    await page.evaluateOnNewDocument(() => Object.defineProperty(crypto, "randomUUID", { value: undefined }));
    await open();
    await write("See these");
    api.refuse(503, isUpload);
    await attach("one.png");
    await page.waitForSelector('.comment-upload-pending [role="alert"]');
    expect(await page.$eval('.comment-composer button[type="submit"]', node => (node as HTMLButtonElement).disabled)).toBe(true);
    await press("Retry");
    await attached(1);
    await attach("two.png", "three.png", "four.png", "five.png");
    await attached(4);
    expect(await text(".comment-composer > form > .comment-error")).toBe("Attach up to 4 images.");
    await page.locator('.comment-upload-item [aria-label="Remove image"]').click();
    await attached(3);
    await page.reload();
    await typed("See these");
    await attached(3);
    await press("Send");
    await closed();
    expect(api.posted()[0].attachmentIds).toHaveLength(3);
  });

  it("mentions a person with the right place in the text", async () => {
    await open();
    await write("Ask @be");
    await page.waitForFunction(() => document.querySelectorAll('.comment-mention-menu [role="option"]').length === 1);
    await page.keyboard.press("Enter");
    await typed("Ask @Ben ");
    await painted();
    expect(await focused()).toBe("Comment");
    await page.keyboard.type("today");
    await page.$eval(editor, node => (node as HTMLTextAreaElement).setSelectionRange(0, 0));
    await page.keyboard.type("Hi! ");
    await press("Send");
    await closed();
    expect(api.posted()).toMatchObject([{ body: "Hi! Ask @Ben today", mentions: [{ userId: "u-ben", label: "Ben", start: 8, end: 12 }] }]);
  });

  it("keeps the text on the screen when the browser refuses to store it", async () => {
    await open();
    await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException("Full", "QuotaExceededError"); }; });
    await write("Do not lose this");
    await page.waitForFunction(() => document.body.textContent!.includes("Draft could not be saved on this device. Keep this page open."));
    await comeBack();
    expect(await value()).toBe("Do not lose this");
    await page.click('[aria-label="Close composer"]');
    await page.locator(saved + " summary").click();
    await page.locator(saved + " a").click();
    await typed("Do not lose this");
  });

  it("discards a draft for good", async () => {
    await open();
    await write("Never mind");
    await page.waitForFunction(() => document.querySelector(".comment-compose-footer")!.textContent!.includes("Draft saved"));
    await press("Discard draft");
    await closed();
    expect(await stored()).toEqual([]);
    await page.reload();
    await page.waitForSelector(".activity-filter");
    expect(await page.$(saved)).toBeNull();
  });

  /** COMPOSER_SHOTS=<folder> saves every state of the composer, for comparing two builds. */
  it.runIf(process.env.COMPOSER_SHOTS)("saves screenshots", async () => {
    await page.evaluateOnNewDocument(() => { if (window.location.search.includes("fresh")) sessionStorage.clear(); });
    await photograph(process.env.COMPOSER_SHOTS!, async (shot, width) => {
      const blur = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      const enter = async (query: string) => {
        await open(query);
        if (width === 390) await page.locator('[aria-label="Expand comments"]').click();
      };
      await page.goto("about:blank");
      const mine = api.add("u-ada", "The summary should lead with the result.", { minutesAgo: 4 });
      api.share("Client review");
      api.share("Board");
      await enter("&fresh");
      await openThread(mine);
      await page.type(quick, "I agree with this");
      await blur();
      await shot("quick");
      await page.locator('.quick-comment [aria-label="More"]').click();
      await page.waitForSelector(editor);
      await page.waitForFunction(() => document.querySelector(".comment-compose-footer")!.textContent!.includes("Draft saved"));
      await blur();
      await shot("reply");
      await page.click('[aria-label="Close composer"]');
      await page.locator('[aria-label="All comments"]').click();
      await page.locator(saved + " summary").click();
      await blur();
      await shot("drafts");
      if (width === 390) await page.locator(".comment-add").click();
      else await page.locator('.quick-comment [aria-label="More"]').click();
      await page.waitForSelector(editor);
      await page.type(editor, "Rename `total` in the table, ");
      await attach("figure.png");
      await attached(1);
      api.refuse(503, isUpload);
      await attach("second.png");
      await page.waitForSelector('.comment-upload-pending [role="alert"]');
      await page.waitForSelector(".comment-upload-item img");
      await blur();
      await shot("images");
      await page.locator('.comment-upload-pending [aria-label="Remove image"]').click();
      await page.type(editor, "@");
      await page.waitForSelector('.comment-mention-menu [role="option"]');
      await shot("mention");
      await page.keyboard.press("Enter");
      await page.waitForSelector(".comment-mention-menu", { hidden: true });
      await press("Preview comment style");
      await blur();
      await shot("preview");
      await press("Back to editing");
      await page.locator(".comment-destination [data-trigger]").click();
      await shot("destination");
      await page.keyboard.press("Escape");
      api.refuse(503, isPost);
      await press("Send");
      await page.waitForSelector(".comment-composer .comment-error");
      await painted();
      await blur();
      await shot("failed");
      await press("Discard draft");
      await openThread(mine);
      await editMessage();
      await page.focus(editor);
      await page.keyboard.press("End");
      await page.keyboard.type(" First.");
      api.rewrite(mine, "The summary should lead with the numbers.");
      await press("Send");
      await page.waitForSelector(".comment-conflict");
      await painted();
      await blur();
      await shot("conflict");
      await press("Discard draft");
      await enter("&fresh&select");
      await page.locator(width === 390 ? ".comment-add" : '[aria-label="Select an element"]').click();
      await page.waitForSelector(".comment-selection");
      await blur();
      await shot("choosing");
      await page.evaluate(anchor => (window as unknown as { pick(anchor: object): void }).pick(anchor), heading("Release checklist"));
      await page.locator(width === 390 ? editor : quick).fill("Too long");
      await blur();
      await shot("position");
    });
  }, 180_000);
});
