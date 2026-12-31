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
  const { api, now, page: current, comeBack, text, press, send, focused, painted, photograph } = screen;
  const open = (query?: string) => screen.open(query);
  const box = (kind: string) => `.comment-composer[data-kind="${kind}"] textarea`;
  /** The box for the whole page in the panel, the one in a discussion, the one that replaces a message, and the one beside a place. */
  const editor = box("create"), reply = box("reply"), edit = box("edit"), beside = `.place-card ${editor}`, saved = ".comment-draft-recovery";
  let page: Page;
  beforeEach(() => { page = current(); });

  const value = (selector = editor) => page.$eval(selector, node => (node as HTMLTextAreaElement).value);
  const typed = (wanted: string, selector = editor) => page.waitForFunction((selector, wanted) =>
    (document.querySelector(selector) as HTMLTextAreaElement | null)?.value === wanted, {}, selector, wanted);
  const closed = () => page.waitForSelector(".comment-composer[data-active]", { hidden: true });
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
    await page.waitForSelector(editor + ":enabled");
    await page.type(editor, body);
  };
  const editMessage = async (index = 0) => {
    await page.waitForSelector(".comment-message-menu");
    await page.evaluate(index => { document.querySelectorAll<HTMLElement>(".comment-message-menu")[index].click(); }, index);
    await page.locator('[role="menuitem"]::-p-text(Edit)').click();
    await page.waitForSelector(edit);
  };
  const attach = (...names: string[]) => page.$eval('.comment-composer[data-active] input[type="file"]', (node, names) => {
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
    await page.type(reply, "In section two");
    const held = api.hold(isPost);
    await send();
    await held.arrived;
    await visit(false);
    held.release();
    await page.waitForFunction(() => !document.querySelector(".comment-workspace"));
    await page.waitForNetworkIdle({ idleTime: 100 });
    expect(await stored()).toEqual([]);
    await visit(true);
    await page.waitForSelector(".comment-summary, .comment-conversation");
    expect(await page.$(".comment-composer[data-active]")).toBeNull();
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
    await composeKey(editor, "Enter");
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
    await page.type(reply, "In section two");
    api.refuse(503, isPost, 2);
    await send();
    const alerts = () => page.$$eval('[role="alert"]', nodes => nodes.map(node => [node.textContent, node.closest(".comment-composer") !== null]));
    const once = [["Could not save the change. Your draft is preserved. Try again", true]];
    await page.waitForSelector(".comment-composer .comment-error");
    expect(await alerts()).toEqual(once);
    // A new element is announced again when the next attempt fails as well.
    const first = await page.$(".comment-composer .comment-error");
    await send();
    await page.waitForFunction(node => !node!.isConnected, {}, first);
    await page.waitForSelector(".comment-composer .comment-error");
    expect(await alerts()).toEqual(once);
    expect(await value(reply)).toBe("In section two");
    await page.locator(".comment-send-again").click();
    await closed();
    expect(await alerts()).toEqual([]);
  });

  it("does not say that a comment is unsaved when the answer got lost", async () => {
    await open();
    await write("Please check the total");
    api.refuse(502, isPost);
    await send();
    await page.waitForSelector(".comment-composer .comment-error");
    expect(await text(".comment-composer .comment-error")).toContain("No answer from the server. The change may have been saved.");
  });

  it("lets the reader close the comments while the list is read again after a comment", async () => {
    await open();
    await write("Done here");
    const held = api.hold(({ method, path }) => method === "GET" && /\/comments(\/aggregate)?$/.test(path));
    await send();
    await held.arrived;
    await page.waitForSelector(".comment-conversation");
    await page.locator('[aria-label="Close comments"]').click();
    await page.waitForSelector(".comment-panel", { hidden: true, timeout: 2000 });
    held.release();
  });

  it("starts a comment on a place from the header of a phone and still offers replies", async () => {
    const id = api.add("u-ben", "Where are the figures?");
    await page.setViewport({ width: 390, height: 844 });
    await open("&select");
    await page.locator(".comment-start").click();
    await page.waitForSelector(".comment-selection");
    await page.waitForSelector(".comment-panel", { hidden: true });
    await pick("Release checklist");
    await page.waitForSelector(".comment-composer-sheet textarea");
    await page.type(".comment-composer-sheet textarea", "Too long");
    await send();
    await closed();
    expect(api.posted()).toMatchObject([{ body: "Too long", anchor: heading("Release checklist") }]);
    await page.locator('[aria-label="All comments"]').click();
    await openThread(id);
    await page.type(reply, "In section two");
    await send();
    await page.waitForFunction(() => document.querySelector(".comment-conversation")!.textContent!.includes("In section two"));
  });

  it("keeps the keyboard in the discussion after sending", async () => {
    const id = api.add("u-ben", "Where are the figures?");
    await open();
    await openThread(id);
    await page.type(reply, "In section two");
    await sendByKeyboard();
    await page.waitForFunction(() => document.querySelector(".comment-conversation")!.textContent!.includes("In section two"));
    await painted();
    // The next answer can follow at once.
    expect(await focused()).toBe("Reply");
    await page.keyboard.type("And in three");
    expect(await value(reply)).toBe("And in three");
  });

  it("saves no draft for an edit that changed nothing", async () => {
    const id = api.add("u-ada", "Already posted");
    await open();
    await openThread(id);
    await editMessage();
    expect(await value(edit)).toBe("Already posted");
    // The keyboard goes on after the last letter.
    expect(await page.$eval(edit, node => [(node as HTMLTextAreaElement).selectionStart, (node as HTMLTextAreaElement).selectionEnd])).toEqual([14, 14]);
    await page.keyboard.press("Escape");
    await closed();
    expect(await page.$(saved)).toBeNull();
    expect(await stored()).toEqual([]);
  });

  it("stops asking to sign in once a comment was accepted, even while the access check fails", async () => {
    await open();
    await write("Signed out for a moment");
    api.refuse(401, isPost);
    // The screen cannot ask who is reading, so only the accepted comment shows that the reader is signed in.
    api.refuse(503, ({ path }) => path.endsWith("/comments/permissions"), 100);
    await send();
    await page.waitForSelector(".comment-composer .comment-login");
    await send();
    await closed();
    await page.locator('[aria-label="All comments"]').click();
    await write("Next");
    expect(await page.$(".comment-composer .comment-login")).toBeNull();
  });

  it("says why the comments went away beside a reply that was begun", async () => {
    const id = api.add("u-ben", "Where are the figures?", { replies: Array.from({ length: 7 }, (_, n) => ["u-ben", `Reply ${n}`] as [string, string]) });
    await open();
    await openThread(id);
    await page.type(reply, "On page two");
    api.refuse(403, ({ method, path }) => method === "GET" && path.endsWith("/messages"));
    api.refuse(503, ({ path }) => path.endsWith("/comments/permissions"), 100);
    await page.locator("::-p-text(Load more replies)").click();
    await page.waitForSelector(".comment-conversation", { hidden: true });
    // The panel first asks whether the artifact itself is closed, and then says why.
    await page.waitForFunction(() => document.querySelectorAll(".comment-panel [role=alert]").length === 1);
    await page.waitForFunction(key => sessionStorage.getItem(key)?.includes("On page two"), {}, STORE);
  });

  it("takes the text along when the reader chooses another position", async () => {
    await open("&select");
    await page.locator(".comment-start").click();
    await page.waitForSelector(".comment-selection");
    await pick("Old heading");
    await typed("", beside);
    await page.type(beside, "This title is too long");
    await page.locator('[aria-label="Choose another position"]').click();
    await page.waitForSelector(".comment-selection");
    await pick("New heading");
    await typed("This title is too long", beside);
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

  it("closes the panel while an image is uploading and keeps the text", async () => {
    await open();
    await write("See this");
    const held = api.hold(isUpload);
    await attach("one.png");
    await held.arrived;
    expect(await page.$eval('.comment-composer button[type="submit"]', node => (node as HTMLButtonElement).disabled)).toBe(true);
    await page.click('.reader-engagement [aria-label="Comments"]');
    await page.waitForSelector(".comment-panel", { hidden: true });
    held.release();
    await page.click('.reader-engagement [aria-label="Comments"]');
    await page.locator(editor).click();
    await typed("See this");
    expect(await page.$(".comment-upload-pending, .comment-upload-item")).toBeNull();
  });

  it("sends the text without a broken image and says so", async () => {
    await open();
    await write("See this");
    api.refuse(400, isUpload);
    await attach("broken.png");
    await page.waitForSelector('.comment-upload-pending [role="alert"]');
    await send();
    await closed();
    expect(api.posted()).toMatchObject([{ body: "See this" }]);
    expect(await text(".comment-notice")).toBe("Sent without the image that could not be uploaded.");
  });

  it("shows the images in the order in which they were chosen, whichever is there first", async () => {
    /** The one that was there first is marked, because all of them look the same. */
    const row = () => page.$$eval(".comment-upload-item, .comment-upload-pending", nodes => nodes.map(node => node.matches("[data-early]") ? "early" : node.matches(".comment-upload-item") ? "there" : "coming"));
    await open();
    await write("See these");
    // Both are sent at once, and either can arrive first.
    const held = api.hold(request => isUpload(request) && request.file === "one.png");
    await attach("one.png", "two.png");
    await held.arrived;
    await page.waitForSelector(".comment-upload-item");
    await page.$eval(".comment-upload-item", node => { node.setAttribute("data-early", ""); });
    expect(await row()).toEqual(["coming", "early"]);
    expect(await text(".comment-upload-pending")).toContain("one.png");
    held.release();
    await attached(2);
    expect(await row()).toEqual(["there", "early"]);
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
      document.querySelector<HTMLElement>(".comment-composer[data-active] textarea")!.focus();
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
    const refresh = api.hold(({ path, method }) => method === "GET" && path.endsWith("/aggregate") && api.posted().length === 1);
    await page.type(editor, "General feedback");
    await send();
    await refresh.arrived;
    await page.waitForSelector(reply + ":enabled");
    await page.type(reply, "Thread reply");
    expect(await value(reply)).toBe("Thread reply");
    refresh.release();
    await page.waitForSelector('.comment-composer[data-active] button[type="submit"]:enabled');
    await send();
    await expect.poll(() => api.posted().map(({ body }) => body)).toEqual(["General feedback", "Thread reply"]);
  });

  it("goes on here with a comment from a version that its writer can no longer open", async () => {
    const anchor = { kind: "document", schemaVersion: 1, filePath: "index.html" }, body = "Lead with the result. ".repeat(6).trim();
    api.allow({ canReadVersions: false, canAggregate: false });
    await seed({ '["v1",{"kind":"main"},"create","",""]': { scope: { siteId: "site", versionId: "v1", entry: { kind: "main" } }, kind: "create", anchor, requestId: null, body, updatedAt: now - 9000 } });
    await screen.visit();
    await page.waitForSelector(saved);
    const address = page.url();
    await page.locator(saved + " a").click();
    await typed(body);
    expect(page.url()).toBe(address);
    await send();
    await expect.poll(() => api.posted()).toMatchObject([{ body, scope: { versionId: "v2" } }]);
    await closed();
    expect(await stored()).toEqual([]);
  });

  it("offers the text of a reply once more when its link has moved on to another version", async () => {
    const earlier = { siteId: "site", versionId: "v1", entry: { kind: "share", shareId: "s1" } };
    await seed({ '["v1",{"kind":"share","shareId":"s1"},"reply","t-old",""]': { scope: earlier, kind: "reply", threadId: "t-old", requestId: null, body: "I would wait", updatedAt: now - 9000 } });
    await open("&share");
    await page.waitForSelector(saved);
    expect(api.posted()).toEqual([]);
    await page.locator(saved + " a").click();
    await typed("I would wait");
    await page.waitForSelector("::-p-text(Your reply is now a comment on the whole page.)");
    await send();
    await expect.poll(() => api.posted()).toMatchObject([{ body: "I would wait", scope: { versionId: "v2", entry: { kind: "share" } } }]);
    await expect.poll(stored).toEqual([]);
  });

  describe("while the comments are turned off", () => {
    const held = ".comment-held", OFF = "You can no longer write here. Your draft is preserved.";
    const off = async () => { api.allow({ canCreate: false, canReply: false }); await comeBack(); await page.waitForSelector(held); };
    const mayBeSent = () => page.$eval('.comment-composer[data-active] button[type="submit"]', node => !(node as HTMLButtonElement).disabled);

    it.each(["comment", "reply", "edit"] as const)("keeps the text of a %s to be copied and says why it cannot be sent", async kind => {
      const id = api.add(kind === "edit" ? "u-ada" : "u-ben", "Said before"), field = kind === "comment" ? editor : kind === "reply" ? reply : '.comment-composer[data-kind="edit"] textarea';
      await open();
      if (kind !== "comment") await openThread(id);
      if (kind === "edit") await editMessage();
      await page.type(field, " I agree");
      const box = (await page.$(field))!, before = await box.evaluate(node => (node as HTMLTextAreaElement).value);
      await off();
      expect(await text(held)).toBe(OFF);
      expect(await mayBeSent()).toBe(false);
      await page.keyboard.type(" with Ben");
      await sendByKeyboard();
      await typed(before + " with Ben", field);
      expect(api.count(({ method }) => method !== "GET")).toBe(0);
      api.allow({});
      await comeBack();
      await page.waitForSelector(held, { hidden: true });
      expect(await mayBeSent()).toBe(true);
      expect(await box.evaluate(node => node.isConnected && node === document.activeElement)).toBe(true);
    });
  });

  it("keeps an image on its way when the comments are turned off, and lets its writer take it away", async () => {
    await open();
    await page.waitForSelector(editor + ":enabled");
    await page.focus(editor);
    const upload = api.hold(isUpload, 500);
    await attach("figure.png");
    await upload.arrived;
    api.allow({ canCreate: false, canReply: false });
    await comeBack();
    await page.waitForSelector(".comment-held");
    upload.release();
    await page.waitForSelector('.comment-upload-pending [role="alert"]');
    await page.locator('.comment-upload-pending [aria-label="Remove image"]').click();
    await page.waitForSelector(".comment-held", { hidden: true });
  });

  it("holds an edit when its writer may not even read the comments any more", async () => {
    const id = api.add("u-ada", "Approve 38?");
    await open();
    await openThread(id);
    await editMessage();
    await page.type(edit, " Or 40?");
    api.allow({ canRead: false, canCreate: false, canReply: false });
    await comeBack();
    await page.waitForSelector(".comment-held");
    await typed("Approve 38? Or 40?", edit);
    expect(await page.$eval('.comment-composer[data-active] button[type="submit"]', node => (node as HTMLButtonElement).disabled)).toBe(true);
  });

  it("says when a text was changed after somebody else had answered it", async () => {
    const alone = api.add("u-ada", "Approve 38?", { minutesAgo: 9, replies: [["u-ada", "Or not?"]] }), asked = api.add("u-ada", "Approve 40?", { minutesAgo: 5, replies: [["u-ben", "Yes"], ["u-ada", "Thanks"]] });
    await open();
    const change = async (index: number) => {
      await editMessage(index);
      await page.type(edit, " Today?");
      await sendByKeyboard();
      await page.waitForSelector(edit, { hidden: true });
      await expect.poll(() => text(".comment-conversation")).toContain("edited");
      return page.$$eval("[data-message-id]", messages => messages.map(message => message.querySelector(".comment-edited-later")?.textContent ?? ""));
    };
    await openThread(alone);
    expect(await change(0)).toEqual(["", ""]);
    await page.locator('[aria-label="All comments"]').click();
    await openThread(asked);
    // What was written after the answer does not count.
    expect(await change(1)).toEqual(["", "", ""]);
    expect(await change(0)).toEqual(["Edited after a reply", "", ""]);
  });

  describe("while the artifact is closed to its reader", () => {
    const covered = () => page.evaluate(() => document.documentElement.dataset.closed);
    const isPage = ({ path }: Request) => path.endsWith("/artifacts/demo");
    const sendable = () => page.$eval('.comment-composer[data-active] button[type="submit"]', node => !(node as HTMLButtonElement).disabled);
    const shut = async () => { api.shut(true); await comeBack(); await expect.poll(covered).toBe("true"); };

    it("keeps the text of an edit without its discussion, and goes on with it there", async () => {
      const id = api.add("u-ada", "Approve 38?");
      await open();
      await openThread(id);
      await editMessage();
      await page.type(edit, " Or 40?");
      await shut();
      await typed("Approve 38? Or 40?", edit);
      expect(await sendable()).toBe(false);
      expect(await text(".comment-error")).toBe("This discussion is no longer available with your current access. Copy your text before you leave.");
      const [field, panel] = await page.evaluate(selector => [selector, ".activity-panel"].map(name => { const { left, right } = document.querySelector(name)!.getBoundingClientRect(); return { left, right }; }), edit);
      expect([field.left - panel.left, panel.right - field.right].every(room => room >= 8)).toBe(true);
      expect(await page.$(".comment-message-menu")).toBeNull();
      api.shut(false);
      await comeBack();
      await expect.poll(covered).toBe("false");
      await page.waitForSelector(".thread-scroll");
      await typed("Approve 38? Or 40?", edit);
      expect(await sendable()).toBe(true);
    });

    it("stays closed while the server gives no clear answer, and sends nothing", async () => {
      await open();
      await write("Is this right?");
      await shut();
      const asked = api.count(isPage);
      api.refuse(503, isPage, 20);
      await comeBack();
      await expect.poll(() => api.count(isPage)).toBeGreaterThan(asked);
      await page.focus(editor);
      await sendByKeyboard();
      expect([await covered(), await sendable(), api.posted()]).toEqual(["true", false, []]);
      await typed("Is this right?");
    });

    it("is not closed when only its discussion is, as behind a link whose reader looks at another version", async () => {
      await open("&share&pinned");
      await write("Is this right?");
      api.refuse(404, ({ path }) => path.includes("/comments"), 50);
      const asked = api.count(isPage);
      await comeBack();
      await expect.poll(() => api.count(isPage)).toBeGreaterThan(asked);
      await page.waitForSelector(".comment-error");
      expect(await covered()).toBe("false");
    });

    it.each([["&share", "false", 1], ["&pinned", "true", 0]] as const)("with %s tells a newer version from an earlier one that is over", async (query, closed, notices) => {
      api.allow({ canReadVersions: false, canAggregate: false });
      await open(query);
      await write("Is this right?");
      api.supersede("v3");
      await comeBack();
      await page.waitForSelector(".comment-newer, .comment-error");
      expect([await covered(), (await page.$$(".comment-newer")).length]).toEqual([closed, notices]);
      await typed("Is this right?");
    });
  });

  it("says that a comment was deleted while its writer was editing it", async () => {
    const id = api.add("u-ada", "Approve 38?");
    await open();
    await openThread(id);
    await editMessage();
    await page.type('.comment-composer[data-kind="edit"] textarea', " Or 40?");
    api.erase(id);
    await comeBack();
    await page.waitForSelector(".comment-held");
    expect(await text(".comment-held")).toBe("This comment was deleted. Your draft is preserved.");
    await typed("Approve 38? Or 40?", '.comment-composer[data-kind="edit"] textarea');
  });

  describe("while a new version takes the place of the one that a reader may see", () => {
    const newer = ".comment-newer", GONE = "This discussion is no longer available with your current access.";
    const replaced = async () => { api.supersede("v3"); await comeBack(); };
    const caret = (selector: string) => page.$eval(selector, node => (node as HTMLTextAreaElement).selectionStart);
    const refresh = (automatic: boolean) => page.evaluate(automatic => window.dispatchEvent(
      new CustomEvent("reslope:refresh", { cancelable: true, detail: { versionId: "v3", automatic } })), automatic);
    beforeEach(() => api.allow({ canReadVersions: false, canAggregate: false }));

    it("lets them write on in the same place and takes the words along when they ask for it", async () => {
      api.add("u-ben", "Said on version 2");
      await open();
      await write("Why is Basic 38");
      const field = await page.$(editor);
      for (let n = 0; n < 3; n++) await page.keyboard.press("ArrowLeft");
      expect(await refresh(true)).toBe(false);
      await replaced();
      await page.waitForSelector(newer);
      await page.keyboard.type("x");
      await typed("Why is Basicx 38");
      expect(await caret(editor)).toBe(13);
      expect(await field!.evaluate(node => node.isConnected && node === document.activeElement)).toBe(true);
      expect(await text(newer)).toContain("There is a new version of this page. Your text goes on there as a comment on the whole page.");
      expect(await text("#artifact-comments")).not.toContain(GONE);
      expect(await text("#artifact-comments")).not.toContain("Said on version 2");
      // Sending does not post to a version that is over, nor to one that nobody has seen.
      await sendByKeyboard();
      await typed("Why is Basicx 38");
      await page.waitForSelector(newer, { hidden: true });
      await expect.poll(focused).toBe("Comment");
      expect(api.posted()).toEqual([]);
      await sendByKeyboard();
      await expect.poll(() => api.posted()).toMatchObject([{ body: "Why is Basicx 38", scope: { versionId: "v3" } }]);
      await expect.poll(stored).toEqual([]);
    });

    it("keeps the field of a reply without the discussion, and goes on with it in the thread", async () => {
      const id = api.add("u-ben", "Said on version 2");
      await open();
      await openThread(id);
      await page.type(reply, "I agree");
      await replaced();
      await page.waitForSelector(newer);
      await page.keyboard.type(" with Ben");
      await typed("I agree with Ben", reply);
      expect(await text(newer)).toContain("There is a new version of this page. Your draft is preserved.");
      expect(await text("#artifact-comments")).not.toContain("Said on version 2");
      await page.locator(newer + " ::-p-text(Show new version)").click();
      await page.waitForSelector("::-p-text(Said on version 2)");
      await typed("I agree with Ben", reply);
      await expect.poll(focused).toBe("Reply");
    });

    it("sends a reply to its thread without another look", async () => {
      const id = api.add("u-ben", "Said on version 2");
      await open();
      await openThread(id);
      await page.type(reply, "Agreed");
      await replaced();
      await page.waitForSelector(newer);
      await sendByKeyboard();
      await expect.poll(() => api.posted()).toMatchObject([{ body: "Agreed" }]);
      await expect.poll(stored).toEqual([]);
    });

    it("goes on with the text that was being written, and not with an older draft", async () => {
      const id = api.add("u-ben", "Said on version 2");
      await open();
      await openThread(id);
      await page.type(reply, "An answer for later");
      await page.locator('[aria-label="All comments"]').click();
      // Leaving a thread is a step back in the history, which takes a moment.
      await page.waitForFunction(() => !location.hash);
      await new Promise(resolve => setTimeout(resolve, 300));
      await write("The words of now");
      await replaced();
      await page.locator(newer + " ::-p-text(Show new version)").click();
      await page.waitForSelector(newer, { hidden: true });
      await typed("The words of now");
      expect((await stored()).map(({ body }) => body).sort()).toEqual(["An answer for later", "The words of now"]);
    });

    it("asks for the earlier copy first when the answer to a comment was lost", async () => {
      await open();
      await write("Sent once");
      api.lose(({ method, path }) => method === "POST" && path.endsWith("/comments"));
      await send();
      await page.waitForSelector(".comment-error");
      await page.waitForNetworkIdle({ idleTime: 100 });
      await replaced();
      await page.waitForSelector(newer);
      expect(await text(newer)).toContain("Your draft is preserved.");
      await sendByKeyboard();
      await expect.poll(stored).toEqual([]);
      expect(new Set(api.posted().map(({ clientRequestId }) => clientRequestId)).size).toBe(1);
      expect(new Set(api.posted().map(({ scope }) => (scope as { versionId: string }).versionId))).toEqual(new Set(["v2"]));
    });

    it("offers nobody to mention any more", async () => {
      await open();
      await write("@");
      await page.waitForSelector("[role=listbox] [role=option]");
      await replaced();
      await page.waitForSelector(newer);
      expect(await page.$("[role=listbox]")).toBeNull();
    });

    it("says so after a refused send, before the page has noticed", async () => {
      await open();
      await write("Too late");
      api.supersede("v3");
      await send();
      await page.waitForSelector(newer);
      await typed("Too late");
      expect(await page.$(".comment-error")).toBeNull();
    });

    it("shows the new version by itself as soon as the text is gone", async () => {
      await open();
      await write("Never mind");
      expect(await refresh(true)).toBe(false);
      await replaced();
      await page.waitForSelector(newer);
      await press("Discard draft");
      await page.waitForSelector(newer, { hidden: true });
      await page.waitForSelector(editor + ":enabled");
      expect(await value()).toBe("");
    });

    it("tells a reader who writes nothing about the version too, and not about their access", async () => {
      await open();
      await replaced();
      await page.waitForSelector(".comment-panel .ds-banner ::-p-text(There is a new version of this page.)");
      expect(await text("#artifact-comments")).not.toContain(GONE);
      await page.locator(".comment-panel .ds-banner ::-p-text(Show new version)").click();
      await page.waitForSelector(editor + ":enabled");
    });

    it("says that access is gone when there is no new version", async () => {
      api.add("u-ben", "For readers only");
      await open();
      await write("Still there?");
      const refused = api.refuse(404, ({ path }) => /\/permissions$/.test(path), Infinity);
      await comeBack();
      await page.waitForSelector(".comment-error");
      expect(await text(".comment-error")).toContain(GONE + " Your draft is preserved.");
      expect(await text("#artifact-comments")).not.toContain("For readers only");
      await page.keyboard.type(" Yes");
      await typed("Still there? Yes");
      void refused;
    });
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
    await typed("Reply from last week", reply);
    expect((await stored()).map(({ body }) => body).sort()).toEqual(["Comment from last week", "Reply from last week", "Without a position in its key"]);
    await send();
    await closed();
    expect(api.posted()).toMatchObject([{ body: "Reply from last week", clientRequestId: REQUEST }]);
    await page.locator('[aria-label="All comments"]').click();
    await page.waitForSelector(saved);
    expect(await page.$$eval(saved + " a", links => links.map(link => link.textContent))).toEqual(
      expect.arrayContaining(["Draft · Comment from last week", "Draft · Without a position in its key"]));
  });

  it("repeats a failed request unchanged, and gives its comment the text written since", async () => {
    await open();
    await write("Total is wrong");
    api.refuse(503, isPost);
    await send();
    await page.waitForSelector(".comment-composer .comment-error");
    await page.reload();
    await typed("Total is wrong");
    // The server saves this one, but its answer is lost.
    api.lose(isPost);
    await send();
    await page.waitForSelector(".comment-composer .comment-error");
    await page.type(editor, "!");
    await page.reload();
    await typed("Total is wrong!");
    await send();
    await closed();
    expect(api.posted().map(({ body }) => body)).toEqual(Array(3).fill("Total is wrong"));
    expect(new Set(api.posted().map(({ clientRequestId }) => clientRequestId)).size).toBe(1);
    await page.waitForFunction(() => document.querySelector(".comment-conversation")?.textContent.includes("Total is wrong!"));
    expect(await stored()).toEqual([]);
  });

  it("shows the comment with the text as an edit when only the change failed", async () => {
    await open();
    await write("Total is wrong");
    api.lose(isPost);
    await send();
    await page.waitForSelector(".comment-composer .comment-error");
    await page.type(editor, "!");
    api.refuse(503, ({ method }) => method === "PATCH");
    await send();
    await typed("Total is wrong!", edit);
    await page.waitForSelector(".comment-composer[data-kind=edit] .comment-error");
    await page.click('.comment-composer[data-kind="edit"] button[type="submit"]');
    await closed();
    await page.waitForFunction(() => document.querySelector(".comment-conversation")?.textContent.includes("Total is wrong!"));
    expect(api.posted()).toHaveLength(2);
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
    await send();
    await closed();
    expect(api.posted()).toMatchObject([{ body: "For the client", scope: { entry: { kind: "share", shareId: share } } }]);
    expect((await stored()).map(({ body }) => body)).toEqual(["For the team"]);
  });

  it("keeps a private reply with its author when another account takes over", async () => {
    const id = api.add("u-ada", "Where should the figures go?");
    await open();
    await openThread(id);
    const author = async () => {
      await page.waitForSelector(".comment-conversation .comment-author b");
      return text(".comment-conversation .comment-author span:has(> b)");
    };
    expect(await author()).toContain("(you)");
    await page.type(reply, "My unfinished answer");
    await expect.poll(async () => (await stored()).map(item => item.body)).toContain("My unfinished answer");

    api.become("u-ben");
    await comeBack();
    await page.waitForFunction(() => !document.querySelector(".comment-conversation"));
    await openThread(id);
    expect(await author()).not.toContain("(you)");
    expect(await value(reply)).toBe("");
    expect(await page.$(saved)).toBeNull();
    await page.type(reply, "A different answer");

    api.become("u-ada");
    await comeBack();
    await typed("My unfinished answer", reply);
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
    await send();
    await page.waitForSelector(".comment-conflict");
    expect(await text(".comment-conflict blockquote")).toBe("Wording from another tab");
    expect(await value(edit)).toBe("First wording of mine");
    await press("Go on with my text");
    await send();
    await closed();
    await page.waitForFunction(() => document.querySelector(".comment-conversation")!.textContent!.includes("First wording of mine"));
  });

  it("uploads up to four images, retries a failed one and sends them with the draft", async () => {
    // A browser on a plain HTTP origin may have getRandomValues but no randomUUID.
    await page.evaluateOnNewDocument(() => Object.defineProperty(crypto, "randomUUID", { value: undefined }));
    await open();
    await write("See these");
    api.refuse(503, isUpload);
    await attach("one.png");
    await page.waitForSelector('.comment-upload-pending [role="alert"]');
    await press("Try again");
    await attached(1);
    await attach("two.png", "three.png", "four.png", "five.png");
    await attached(4);
    expect(await text(".comment-field > .comment-error")).toBe("A comment can have 4 images.");
    await page.locator('.comment-upload-item [aria-label="Remove image"]').click();
    await attached(3);
    await page.reload();
    await typed("See these");
    await attached(3);
    await send();
    await closed();
    expect(api.posted()[0].attachmentIds).toHaveLength(3);
  });

  it("leaves the keyboard in the text while a name is typed, and gives way to Escape", async () => {
    await open();
    await write("Hello @b");
    await page.waitForSelector('.comment-mention-menu [role="option"]');
    expect(await page.$(".comment-mention-menu input")).toBeNull();
    expect(await focused()).toBe("Comment");
    expect(await page.$eval(editor, node => document.getElementById(node.getAttribute("aria-activedescendant")!)?.textContent)).toContain("Ben");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".comment-mention-menu", { hidden: true });
    await page.keyboard.type("en, hello @c");
    await page.waitForFunction(() => document.querySelector('.comment-mention-menu [role="option"]')?.textContent?.includes("Cleo"));
    expect(await value()).toBe("Hello @ben, hello @c");
    await page.locator('.comment-mention-menu [role="option"]').click();
    await typed("Hello @ben, hello @Cleo ");
    expect(await focused()).toBe("Comment");
  });

  it("attaches a picture that is dropped anywhere on the comments", async () => {
    await open();
    await write("See the figure");
    const drag = (type: string) => page.$eval(".comment-panel-heading", (node, type) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([new Uint8Array(8)], "figure.png", { type: "image/png" }));
      return node.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }));
    }, type);
    expect(await drag("dragover")).toBe(false);
    await page.waitForSelector(".comment-drop");
    expect(await drag("drop")).toBe(false);
    await attached(1);
    expect(await page.$(".comment-drop")).toBeNull();
    expect(await value()).toBe("See the figure");
  });

  it("keeps the keyboard in the text while it is being sent, and says that a slow answer is on its way", async () => {
    await open();
    await write("Please check the total");
    const held = api.hold(isPost);
    await send();
    await held.arrived;
    await page.waitForSelector('.comment-composer [aria-label="Sending…"] .spin');
    expect(await focused()).toBe("Sending…");
    held.release();
    await closed();
  });

  it("says that the reader is offline", async () => {
    await open();
    await write("Please check the total");
    await page.setOfflineMode(true);
    await send();
    await page.waitForSelector(".comment-composer .comment-error");
    expect(await text(".comment-composer .comment-error")).toContain("You are offline.");
    await page.setOfflineMode(false);
    await page.locator(".comment-send-again").click();
    await closed();
    expect(api.posted()).toHaveLength(1);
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
    await send();
    await closed();
    expect(api.posted()).toMatchObject([{ body: "Hi! Ask @Ben today", mentions: [{ userId: "u-ben", label: "Ben", start: 8, end: 12 }] }]);
  });

  it("keeps every letter of a name when the comments change under each key", async () => {
    await open();
    await page.evaluate(() => { document.addEventListener("keydown", () => window.dispatchEvent(new Event("redraw")), true); });
    await write("Ask @be");
    expect(await value()).toBe("Ask @be");
    await page.waitForFunction(() => document.querySelectorAll('.comment-mention-menu [role="option"]').length === 1);
  });

  it("looks for people again from the keyboard", async () => {
    await open();
    await write("Ask ");
    api.refuse(503, ({ path }) => path.endsWith("/mentions"));
    await page.locator('[aria-label="Mention someone"]').click();
    const again = await page.waitForSelector(".comment-mention-menu ::-p-text(Try again)");
    await again!.focus();
    await page.keyboard.press("Enter");
    await page.waitForSelector('.comment-mention-menu [role="option"]');
  });

  it("keeps the text on the screen when the browser refuses to store it", async () => {
    await open();
    await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException("Full", "QuotaExceededError"); }; });
    await write("Do not lose this");
    await page.waitForFunction(() => document.body.textContent!.includes("Your draft is not saved on this device. Leave this page open."));
    await comeBack();
    expect(await value()).toBe("Do not lose this");
    await page.keyboard.press("Escape");
    await page.locator(saved + " a").click();
    await typed("Do not lose this");
  });

  it("discards a draft for good", async () => {
    await open();
    await write("Never mind");
    await expect.poll(stored).toMatchObject([{ body: "Never mind" }]);
    await press("Discard draft");
    await closed();
    expect(await stored()).toEqual([]);
    await page.reload();
    await page.waitForSelector(".comment-empty");
    expect(await page.$(saved)).toBeNull();
  });

  /** COMPOSER_SHOTS=<folder> saves every state of the composer, for comparing two builds. */
  it.runIf(process.env.COMPOSER_SHOTS)("saves screenshots", async () => {
    await page.evaluateOnNewDocument(() => { if (window.location.search.includes("fresh")) sessionStorage.clear(); });
    await photograph(process.env.COMPOSER_SHOTS!, async (shot, width) => {
      const blur = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      const phone = width === 390, all = () => page.locator('[aria-label="All comments"]').click();
      const enter = async (query: string) => {
        await open(query);
        if (phone) await page.locator('.activity-grabber').click();
      };
      await page.goto("about:blank");
      const mine = api.add("u-ada", "The summary should lead with the result.", { minutesAgo: 4 });
      api.share("Client review");
      api.share("Board");
      await enter("&fresh");
      await openThread(mine);
      await page.type(reply, "I agree with this");
      await expect.poll(stored).toMatchObject([{ body: "I agree with this" }]);
      await blur();
      await shot("reply");
      await all();
      await blur();
      await shot("drafts");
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
      await page.locator(".comment-destination [data-trigger]").click();
      await shot("destination");
      await page.keyboard.press("Escape");
      api.refuse(503, isPost);
      await send();
      await page.waitForSelector(".comment-composer .comment-error");
      await painted();
      await blur();
      await shot("failed");
      await press("Discard draft");
      await openThread(mine);
      await editMessage();
      await page.keyboard.press("End");
      await page.keyboard.type(" First.");
      api.rewrite(mine, "The summary should lead with the numbers.");
      await send();
      await page.waitForSelector(".comment-conflict");
      await painted();
      await blur();
      await shot("conflict");
      await press("Cancel");
      await enter("&fresh&select");
      await page.locator(".comment-start").click();
      await page.waitForSelector(".comment-selection");
      await blur();
      await shot("choosing");
      await pick("Release checklist");
      await page.locator(phone ? ".comment-composer-sheet textarea" : beside).fill("Too long");
      await blur();
      await shot("position");
    });
  }, 180_000);
});
