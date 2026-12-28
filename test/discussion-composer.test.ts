import { beforeEach, describe, expect, it, vi } from "vitest";
import { COMMENT_LIMITS, type CommentAttachment, type CommentMessage, type CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { createComposer, type Target } from "@reslope/ui/comments/core/composer";
import type { Draft } from "@reslope/ui/comments/core/drafts";
import { inOrder } from "@reslope/ui/comments/core/images";

const scope = { siteId: "site", versionId: "v2", entry: { kind: "main" as const } };
const share = { ...scope, entry: { kind: "share" as const, shareId: "client" } };
const page = (filePath = "index.html") => ({ kind: "document" as const, schemaVersion: 1 as const, filePath });
const comment = (filePath?: string): Target => ({ kind: "create", scope, anchor: page(filePath) });
const image = (id: string) => ({ id, name: `${id}.png`, mimeType: "image/png", byteSize: 8, width: 2, height: 1 }) as CommentAttachment;
const message = (body: string, revision = 1) => ({ id: "m1", revision, content: { state: "visible", body, format: "lightweight" }, attachments: [image("posted")] }) as unknown as CommentMessage;
const thread = (body = "Posted", revision?: number, allowed = true) => ({ thread: { id: "t1" }, space: scope, messages: { items: [message(body, revision)] },
  permissions: { canReply: allowed, messages: { m1: { canEdit: allowed } } } }) as unknown as CommentThreadDetail;
const reply: Target = { kind: "reply", thread: thread() };
const edit: Target = { kind: "edit", thread: thread(), message: message("Posted") };
const refusal = (status: number, reason?: string) => Object.assign(new Error("Refused"), { status, reason });

let stored: Draft[], full: boolean, ids: number;
let timer: (() => void) | null;
/** The uploads under way, for a test to finish. */
let uploads: { name: string; percent(value: number): void; accept(image: CommentAttachment, resized?: boolean): void; refuse(code?: string): void; cancel: ReturnType<typeof vi.fn> }[];
const outbox = { send: vi.fn(), latest: vi.fn(), forget: vi.fn(), upload(_: unknown, file: File, percent: (value: number) => void) {
  let resolve!: (answer: { image: CommentAttachment; resized: boolean }) => void, reject!: (cause: Error) => void;
  const done = new Promise<{ image: CommentAttachment; resized: boolean }>((yes, no) => { resolve = yes; reject = no; }), cancel = vi.fn(() => reject(new Error("Cancelled")));
  uploads.push({ name: file.name, percent, accept: (image, resized = false) => resolve({ image, resized }), refuse: code => reject(Object.assign(new Error("Refused"), { code })), cancel });
  return { done, cancel };
} };
const file = (name = "one.png", type = "image/png", size = 8) => new File([new Uint8Array(size)], name, { type });
const settled = () => new Promise(resolve => setTimeout(resolve));
const refused = vi.fn();
const source = { access: vi.fn(), thread: vi.fn() };
function start() {
  const composer = createComposer({
    store: { read: () => stored, write: drafts => { if (full) throw new Error("Full"); stored = drafts.filter(draft => draft.body || draft.attachments?.length); } },
    outbox, newId: () => `request-${++ids}`,
    clock: { now: () => 1000, after: (_, run) => { timer = run; return () => { timer = null; }; } },
  });
  composer.start(refused);
  return composer;
}
const bodies = () => stored.map(({ body }) => body);
const sentIds = () => outbox.send.mock.calls.map(call => call[2]);
const anywhere = () => true;

beforeEach(() => {
  stored = []; uploads = []; full = false; ids = 0; timer = null;
  vi.resetAllMocks();
  outbox.send.mockResolvedValue({ thread: thread(), message: message("Posted") });
  source.access.mockResolvedValue({ canCreate: true, userId: "ada" });
  source.thread.mockResolvedValue(thread());
});

describe("writing", () => {
  it("stores the text shortly after the last change and tells when it is safe", () => {
    const composer = start();
    composer.open(reply);
    composer.type("One");
    composer.type("One two");
    expect([bodies(), composer.getState().saved]).toEqual([[], false]);
    timer!();
    expect([bodies(), composer.getState().saved]).toEqual([["One two"], true]);
    composer.type("");
    timer!();
    expect([bodies(), composer.getState().saved]).toEqual([[], false]);
  });

  it("keeps one text per target and gives it back", () => {
    const composer = start();
    composer.open(comment());
    composer.type("Comment");
    composer.open(reply);
    expect(composer.getState().text.body).toBe("");
    composer.type("Reply");
    composer.open(comment());
    expect(composer.getState().text.body).toBe("Comment");
    expect(composer.leave()).toBe(true);
    expect(composer.getState()).toMatchObject({ target: null, text: { body: "" } });
    expect(bodies().sort()).toEqual(["Comment", "Reply"]);
  });

  it("stays with a text the browser refuses to store, and says so", () => {
    const composer = start();
    composer.open(comment());
    composer.type("Only here");
    full = true;
    expect(composer.open(reply)).toBe(false);
    expect(composer.reposition()).toBe(false);
    expect(composer.moveTo(share)).toBe(false);
    expect(composer.getState().text.body).toBe("Only here");
    expect(refused).toHaveBeenCalledTimes(3);
    expect(composer.store()).toBe(false);
  });

  it("does not leave while an image is on its way", () => {
    const composer = start();
    composer.open(comment());
    composer.addImages([file()]);
    expect([composer.open(reply), composer.moveTo(share), composer.store()]).toEqual([false, false, false]);
    composer.cancelUpload(composer.getState().uploads[0].id);
    expect(uploads[0].cancel).toHaveBeenCalled();
    expect(composer.open(reply)).toBe(true);
  });

  it("starts an edit from the posted comment and keeps a draft only when it differs", () => {
    const composer = start();
    composer.open(edit);
    expect(composer.getState().text).toMatchObject({ body: "Posted", images: [{ id: "posted" }] });
    composer.save();
    expect(stored).toEqual([]);
    composer.type("Posted!");
    composer.save();
    expect(stored).toMatchObject([{ kind: "edit", messageId: "m1", revision: 1, body: "Posted!" }]);
    composer.type("Posted");
    composer.removeImage(image("posted"));
    expect(stored).toMatchObject([{ body: "Posted", attachments: [] }]);
    expect(outbox.forget).not.toHaveBeenCalled();
  });

  it("moves mentions along with the text and forgets a broken one", () => {
    const composer = start();
    composer.open(reply);
    composer.type("Ask @be now");
    expect(composer.mention({ userId: "ben", label: "Ben" }, 4, 7)).toBe(9);
    expect(composer.getState().text.body).toBe("Ask @Ben  now");
    composer.type("Hi. Ask @Ben  now");
    composer.type("`Hi`. Ask @Ben  now");
    expect(composer.getState().text).toMatchObject({ body: "`Hi`. Ask @Ben  now", mentions: [{ userId: "ben", start: 10, end: 14 }] });
    composer.type("`Hi`. Ask @Bn  now");
    composer.save();
    expect(stored[0].mentions).toEqual([]);
  });

  it("names a person in place of another one, and next to one", () => {
    const composer = start(), named = () => composer.getState().text.mentions.map(({ userId, start, end }) => [userId, start, end]);
    composer.open(reply);
    composer.type("@A and Bo");
    composer.mention({ userId: "ann", label: "Ann" }, 0, 2);
    composer.mention({ userId: "lee", label: "Ann Lee" }, 0, 4);
    expect([composer.getState().text.body, named()]).toEqual(["@Ann Lee   and Bo", [["lee", 0, 8]]]);
    composer.type("@@Ann Lee   and Bo");
    composer.mention({ userId: "ann", label: "Ann" }, 0, 1);
    expect([composer.getState().text.body, named()]).toEqual(["@Ann @Ann Lee   and Bo", [["lee", 5, 13], ["ann", 0, 4]]]);
  });

  it("refuses to grow past the longest comment", () => {
    const composer = start();
    composer.open(reply);
    composer.type("x".repeat(COMMENT_LIMITS.body - 1));
    expect(composer.mention({ userId: "ben", label: "Ben" }, 0, 0)).toBeNull();
  });

  it("deletes only the images added since when the text is discarded", async () => {
    const composer = start();
    composer.open(edit);
    composer.addImages([file()]);
    uploads[0].accept(image("new"));
    await settled();
    expect(composer.getState().text.images.map(({ id }) => id)).toEqual(["posted", "new"]);
    composer.discard();
    expect(outbox.forget.mock.calls.map(([{ id }]) => id)).toEqual(["new"]);
    expect([stored, composer.getState().target]).toEqual([[], null]);
  });
});

describe("adding images", () => {
  it("takes up to four usable files and says why others were left out", () => {
    const composer = start();
    composer.open(comment());
    composer.addImages([file("notes.pdf", "application/pdf"), file("huge.png", "image/png", 5 * 1024 * 1024 + 1), file("one.png")]);
    expect(composer.getState()).toMatchObject({ imageRefusal: "file", uploads: [{ name: "one.png", percent: 0, problem: null }] });
    composer.addImages(["two.png", "three.webp", "four.png", "five.png"].map(name => file(name, name.endsWith("webp") ? "image/webp" : "image/png")));
    expect(composer.getState().imageRefusal).toBe("count");
    expect(uploads.map(({ name }) => name)).toEqual(["one.png", "two.png", "three.webp", "four.png"]);
  });

  it("stores an accepted image with the draft, and what the unanswered request said", async () => {
    const composer = start();
    outbox.send.mockRejectedValueOnce(refusal(503));
    composer.open(comment());
    composer.type("See this");
    await expect(composer.send()).rejects.toThrow("Refused");
    composer.addImages([file()]);
    uploads[0].percent(100);
    expect(composer.getState()).toMatchObject({ uploading: true, uploads: [{ percent: 100 }] });
    uploads[0].accept(image("new"), true);
    await settled();
    expect(composer.getState()).toMatchObject({ uploading: false, uploads: [], resized: ["new"] });
    expect(stored).toMatchObject([{ body: "See this", attachments: [{ id: "new" }], requestId: "request-1", sent: { body: "See this", attachments: [] } }]);
  });

  it("tries a refused image again and never adds one that was removed", async () => {
    const composer = start();
    composer.open(comment());
    composer.addImages([file("one.png"), file("two.png"), file("three.png")]);
    uploads[0].refuse("image_too_large");
    uploads[1].refuse("anything else");
    uploads[2].refuse("image_limit");
    await settled();
    const [one, two, three] = composer.getState().uploads;
    expect([one.problem, two.problem, three.problem]).toEqual(["image_too_large", "failed", "image_limit"]);
    composer.cancelUpload(three.id);
    composer.retryUpload(one.id);
    composer.cancelUpload(two.id);
    expect(composer.getState().uploads).toMatchObject([{ name: "one.png", problem: null }]);
    composer.cancelUpload(one.id);
    uploads[3].accept(image("late"));
    await settled();
    expect(composer.getState()).toMatchObject({ uploads: [], text: { images: [] } });
  });

  it("keeps the order in which they were chosen, whichever is there first", async () => {
    const composer = start(), ids = () => composer.getState().text.images.map(({ id }) => id);
    const row = () => inOrder(composer.getState().text.images, composer.getState().uploads).map(each => "percent" in each ? each.name : each.id);
    composer.open(comment());
    composer.addImages(["one.png", "two.png", "three.png"].map(name => file(name)));
    uploads[2].accept(image("three"));
    await settled();
    expect(row()).toEqual(["one.png", "two.png", "three"]);
    uploads[0].refuse();
    uploads[1].accept(image("two"));
    await settled();
    expect([row(), ids()]).toEqual([["one.png", "two", "three"], ["two", "three"]]);
    composer.addImages([file("four.png")]);
    uploads[3].accept(image("four"));
    composer.retryUpload(composer.getState().uploads[0].id);
    await settled();
    expect(row()).toEqual(["one.png", "two", "three", "four"]);
    uploads[4].accept(image("one"));
    await settled();
    expect(ids()).toEqual(["one", "two", "three", "four"]);
    expect(stored[0].attachments).toMatchObject(["one", "two", "three", "four"].map(id => ({ id })));
    await composer.send();
    expect(outbox.send.mock.calls[0][1]).toMatchObject({ images: ["one", "two", "three", "four"].map(id => ({ id })) });
  });

  it("keeps their order when others are removed meanwhile", async () => {
    const composer = start(), ids = () => composer.getState().text.images.map(({ id }) => id);
    composer.open(comment());
    composer.addImages(["one.png", "two.png", "three.png", "four.png"].map(name => file(name)));
    uploads[2].accept(image("three"));
    uploads[3].accept(image("four"));
    await settled();
    composer.removeImage(image("three"));
    composer.cancelUpload(composer.getState().uploads[0].id);
    uploads[1].accept(image("two"));
    await settled();
    expect(ids()).toEqual(["two", "four"]);
  });

  it("knows an edit that the server has with its images in another order", async () => {
    const composer = start();
    composer.open(edit);
    composer.addImages([file()]);
    uploads[0].accept(image("new"));
    await settled();
    outbox.send.mockRejectedValueOnce(refusal(409));
    outbox.latest.mockResolvedValue({ ...message("Posted", 2), attachments: [image("new"), image("posted")] });
    await composer.send();
    expect(composer.getState()).toMatchObject({ target: null, conflict: null });
  });
});

describe("choosing where a comment goes", () => {
  it("takes the text to another position", () => {
    const composer = start();
    composer.open(comment("one.html"));
    composer.type("Too long");
    expect(composer.reposition()).toBe(true);
    expect([composer.getState().target, bodies()]).toEqual([null, ["Too long"]]);
    composer.open(comment("two.html"));
    expect(composer.getState().text.body).toBe("Too long");
    expect(stored).toMatchObject([{ body: "Too long", anchor: page("two.html") }]);
  });

  it("moves the words of a draft here and leaves its images behind", () => {
    const composer = start();
    const old: Draft = { kind: "create", scope: { ...scope, versionId: "v1" }, anchor: page(), body: "From version 1", requestId: "sent-before", attachments: [image("old")], updatedAt: 1 };
    stored = [old];
    expect(composer.open(comment(), old)).toBe(true);
    expect(composer.getState().text).toMatchObject({ body: "From version 1", images: [] });
    expect(stored).toMatchObject([{ body: "From version 1", scope, requestId: null }]);
  });

  it("keeps both drafts when there is one here already", () => {
    const composer = start();
    const old: Draft = { kind: "create", scope: { ...scope, versionId: "v1" }, anchor: page(), body: "Old", requestId: null, updatedAt: 1 };
    stored = [old, { ...old, scope, body: "New" }];
    composer.open(comment(), old);
    composer.save();
    expect(composer.getState().text.body).toBe("New");
    expect(bodies().sort()).toEqual(["New", "Old"]);
  });

  it("leaves the text where it was when the choice is cancelled or the new position has a draft", () => {
    const composer = start();
    composer.open(comment("two.html"));
    composer.type("Already here");
    composer.open(comment("one.html"));
    composer.type("Too long");
    composer.reposition();
    composer.open(comment("two.html"));
    expect(composer.getState().text.body).toBe("Already here");
    composer.open(comment("one.html"));
    composer.reposition();
    composer.leave();
    composer.open(comment("three.html"));
    expect(composer.getState().text.body).toBe("");
    expect(bodies().sort()).toEqual(["Already here", "Too long"]);
  });

  it("never carries a text from one discussion into another", () => {
    const composer = start();
    composer.open(comment());
    composer.type("For the team");
    expect(composer.moveTo(share)).toBe(true);
    expect(composer.getState()).toMatchObject({ target: { scope: share, anchor: page() }, text: { body: "" } });
    composer.open(reply);
    expect(composer.moveTo(share)).toBe(false);
  });
});

describe("sending", () => {
  it("stores the request first, sends once and drops the draft when it is accepted", async () => {
    const composer = start(), opened = thread();
    let accept = (_: object) => {};
    outbox.send.mockImplementation(() => new Promise(resolve => { accept = resolve; }));
    composer.open(comment());
    composer.type("Send me");
    const first = composer.send();
    expect(stored).toMatchObject([{ body: "Send me", requestId: "request-1" }]);
    expect(await composer.send()).toBeUndefined();
    expect(composer.open(reply)).toBe(false);
    accept({ thread: opened, message: opened.messages.items[0] });
    expect(await first).toEqual(opened);
    expect(outbox.send).toHaveBeenCalledOnce();
    expect(composer.getState()).toMatchObject({ target: null, sending: false, drafts: null });
    expect(stored).toEqual([]);
  });

  it("repeats the same request, also after a reload and with another text", async () => {
    let composer = start();
    outbox.send.mockRejectedValue(refusal(503));
    composer.open(reply);
    composer.type("Again");
    await expect(composer.send()).rejects.toThrow("Refused");
    await expect(composer.send()).rejects.toThrow("Refused");
    composer.stop();
    composer = start();
    composer.open(reply);
    await expect(composer.send()).rejects.toThrow("Refused");
    composer.type("Again!");
    await expect(composer.send()).rejects.toThrow("Refused");
    expect(sentIds()).toEqual(["request-1", "request-1", "request-1", "request-1"]);
    expect(outbox.send.mock.lastCall![1]).toMatchObject({ body: "Again" });
  });

  it("drops the stored draft when the reader left before the answer", async () => {
    const composer = start();
    let accept = () => {};
    outbox.send.mockImplementation(() => new Promise(resolve => { accept = () => resolve({ thread: thread(), message: message("On its way") }); }));
    composer.open(reply);
    composer.type("On its way");
    const sending = composer.send();
    composer.stop();
    // Another page of this tab stored something meanwhile.
    stored = [...stored, { ...stored[0], threadId: "t2", body: "Written elsewhere" }];
    accept();
    await sending;
    expect(bodies()).toEqual(["Written elsewhere"]);
  });

  /** Sends a reply and leaves the page. The reader is back before the answer, so the new page has read the draft. */
  async function comeBackTooSoon(body: string) {
    const left = start();
    let accept = () => {};
    outbox.send.mockImplementationOnce(() => new Promise(resolve => { accept = () => resolve({ thread: thread(), message: message(body) }); }));
    left.open(reply);
    left.type(body);
    const sending = left.send();
    left.stop();
    const composer = start();
    await composer.restore(anywhere, source, "ada");
    return { composer, async answer() { accept(); await sending; } };
  }

  it("does not store a sent draft again when the reader is back before the answer", async () => {
    const { composer, answer } = await comeBackTooSoon("Sent before I was back");
    expect(composer.getState().text.body).toBe("Sent before I was back");
    await answer();
    composer.open(comment());
    composer.type("Written elsewhere");
    composer.save();
    expect([bodies(), composer.getState().drafts!.map(({ body }) => body)]).toEqual([["Written elsewhere"], ["Written elsewhere"]]);
    composer.stop();
    expect(bodies()).toEqual(["Written elsewhere"]);
  });

  it("does not store it again either when that page only closes", async () => {
    const { composer, answer } = await comeBackTooSoon("Sent and closed");
    await answer();
    composer.stop();
    expect(bodies()).toEqual([]);
  });

  it("keeps what the reader has changed since, as a change of the same request", async () => {
    const { composer, answer } = await comeBackTooSoon("Sent, then changed");
    composer.type("Sent, then changed again");
    await answer();
    composer.stop();
    expect(stored).toMatchObject([{ body: "Sent, then changed again", requestId: "request-1", sent: { body: "Sent, then changed" } }]);
  });

  it("sends nothing without a text or during an upload", async () => {
    const composer = start();
    expect(await composer.send()).toBeUndefined();
    composer.open(reply);
    composer.type("  ");
    expect(await composer.send()).toBeUndefined();
    composer.type("Text");
    composer.addImages([file()]);
    expect(await composer.send()).toBeUndefined();
    expect(outbox.send).not.toHaveBeenCalled();
  });

  it("sends the text without an image that was refused", async () => {
    const composer = start();
    composer.open(reply);
    composer.type("Text");
    composer.addImages([file()]);
    uploads[0].refuse("image_invalid");
    await settled();
    expect(composer.getState()).toMatchObject({ uploading: false, uploads: [{ problem: "image_invalid" }] });
    await composer.send();
    expect(outbox.send).toHaveBeenCalledTimes(1);
    expect(composer.getState()).toMatchObject({ target: null, uploads: [] });
  });

  it("shows the newer comment before an edit replaces it", async () => {
    const composer = start(), newer = message("Theirs", 2);
    outbox.send.mockRejectedValueOnce(refusal(409));
    outbox.latest.mockResolvedValue(newer);
    composer.open(edit);
    composer.type("Mine");
    await expect(composer.send()).rejects.toThrow("Refused");
    expect(composer.getState()).toMatchObject({ conflict: newer, text: { body: "Mine" } });
    expect(await composer.send()).toBeUndefined();
    composer.acceptConflict();
    expect(stored).toMatchObject([{ body: "Mine", revision: 2 }]);
    await composer.send();
    expect(outbox.send.mock.lastCall![0]).toMatchObject({ message: { revision: 2 } });
  });

  it("does not take a missing image for a newer comment", async () => {
    const composer = start();
    outbox.send.mockRejectedValueOnce(refusal(409, "image_unavailable"));
    composer.open(edit);
    composer.type("Mine");
    await expect(composer.send()).rejects.toThrow("Refused");
    expect(outbox.latest).not.toHaveBeenCalled();
  });
});

describe("after a lost answer", () => {
  type Sent = { body: string; format: string; mentions: object[]; images: CommentAttachment[] };
  let posts: Map<string, CommentMessage>, gone: Set<string>;
  /** What happens to the next requests: the answer is lost after or before the server worked, or the server refuses. */
  let fate: ("after" | "before" | number)[];
  const saved = () => [...posts.values()].map(({ content, attachments }) => ({ ...content, images: attachments!.map(({ id }) => id) }));
  const visible = () => saved().map(content => content.state === "visible" ? content.body : null);

  beforeEach(() => {
    posts = new Map(); gone = new Set(); fate = [];
    outbox.send.mockImplementation(async (target: Target, { body, format, mentions, images }: Sent, id: string) => {
      const next = fate.shift();
      if (next === "before") throw new TypeError("Failed to fetch");
      if (typeof next === "number") throw refusal(next);
      const text = { content: { state: "visible", body: body.trim(), format, mentions }, attachments: images };
      const known = target.kind === "edit" ? [...posts].find(([, { id }]) => id === target.message.id)![0] : id;
      const old = posts.get(known);
      if (target.kind === "edit" && old!.revision !== target.message.revision) throw refusal(409);
      if ((!old || target.kind === "edit") && images.some(({ id }) => gone.has(id))) throw refusal(409, "image_unavailable");
      if (!old) posts.set(known, { id: `m-${posts.size + 1}`, revision: 1, ...text } as unknown as CommentMessage);
      else if (target.kind === "edit") posts.set(known, { ...old, ...text, revision: old.revision + 1 } as unknown as CommentMessage);
      if (next === "after") throw refusal(502);
      const message = posts.get(known)!;
      return { thread: { ...thread(), messages: { items: [message] } }, message };
    });
  });
  const failing = (composer: ReturnType<typeof start>) => expect(composer.send()).rejects.toThrow();

  it.each([["a comment", comment()], ["a reply", reply]])("gives %s the new text instead of posting it twice", async (_, target) => {
    const composer = start();
    fate = ["after"];
    composer.open(target);
    composer.type("Totl");
    await failing(composer);
    composer.type(" Total @be");
    composer.mention({ userId: "ben", label: "Ben" }, 7, 10);
    const opened = await composer.send();
    expect(saved()).toEqual([{ state: "visible", body: "Total @Ben", format: "lightweight", mentions: [{ userId: "ben", label: "Ben", start: 6, end: 10 }], images: [] }]);
    // The new discussion opens with the text the reader sent last.
    if (target.kind === "create") expect(opened!.messages.items[0].content).toMatchObject({ body: "Total @Ben" });
    else expect(opened).toBeNull();
    expect([stored, composer.getState().target]).toEqual([[], null]);
  });

  it.each(["after", "before"] as const)("stays with one comment however many answers are lost (%s)", async when => {
    let composer = start();
    fate = [when, when, "after", "after", when];
    composer.open(comment());
    for (const body of ["One", "Two", "Three"]) { composer.type(body); await failing(composer); }
    composer.stop();
    composer = start();
    composer.open(comment());
    expect(composer.getState().text.body).toBe("Three");
    composer.type("Four");
    await failing(composer);
    // Back to the first text, although a later one may be saved.
    composer.type("One");
    await composer.send().catch(() => composer.send());
    expect(visible()).toEqual(["One"]);
    expect(stored).toEqual([]);
  });

  it.each([["takes", "Two"], ["refuses", "Another"]])("posts a changed text once when the reader is back too soon and the server %s the first one", async (does, changed) => {
    const left = start();
    fate = ["before"];
    left.open(reply);
    left.type("One");
    await failing(left);
    left.type(changed);
    if (does === "takes") posts.set("request-1", message("One"));
    else fate = [422];
    const sending = left.send();
    left.stop();
    const composer = start();
    composer.open(reply);
    expect(composer.getState().text.body).toBe(changed);
    await sending;
    composer.open(comment());
    expect([visible(), stored]).toEqual([[changed], []]);
  });

  it("changes the images too", async () => {
    const composer = start();
    fate = ["after"];
    composer.open(comment());
    composer.type("See");
    composer.addImages([file("one.png"), file("two.png")]);
    uploads[0].accept(image("one")); uploads[1].accept(image("two"));
    await settled();
    await failing(composer);
    composer.removeImage(image("one"));
    composer.addImages([file("three.png")]);
    uploads[2].accept(image("three"));
    await settled();
    await composer.send();
    expect(saved()).toMatchObject([{ body: "See", images: ["two", "three"] }]);
  });

  it("starts anew when the earlier text can no longer be saved, because its image is gone", async () => {
    const composer = start();
    fate = ["before"];
    composer.open(comment());
    composer.type("See");
    composer.addImages([file()]);
    uploads[0].accept(image("one"));
    await settled();
    await failing(composer);
    outbox.forget.mockImplementation(({ id }) => gone.add(id));
    composer.removeImage(image("one"));
    await composer.send();
    expect(saved()).toMatchObject([{ body: "See", images: [] }]);
    const [first, second, third] = sentIds();
    expect([second === first, third === first]).toEqual([true, false]);
  });

  it("forgets a request that was refused, but not one that may have been saved before", async () => {
    const composer = start();
    fate = [400];
    composer.open(comment());
    composer.type("Refused");
    await failing(composer);
    expect(stored).toMatchObject([{ body: "Refused", requestId: null }]);
    fate = ["after", 429];
    composer.type("Saved");
    await failing(composer);
    composer.type("Saved!");
    await failing(composer);
    expect(composer.getState().text.body).toBe("Saved!");
    await composer.send();
    expect(visible()).toEqual(["Saved!"]);
    expect(new Set(sentIds())).toEqual(new Set(["request-1", "request-2", "request-3"]));
    // The last one changed the comment that was there.
    expect(outbox.send.mock.lastCall![0]).toMatchObject({ kind: "edit" });
  });

  it("forgets a refused request also after the reader left, but only that one", async () => {
    for (const other of [false, true]) {
      stored = [];
      let refuse!: (cause: Error) => void;
      outbox.send.mockImplementationOnce(() => new Promise((_, no) => { refuse = no; }));
      const composer = start();
      composer.open(reply);
      composer.type("Monday");
      const sending = composer.send();
      composer.stop();
      if (other) stored = [{ ...stored[0]!, body: "Another", requestId: "other" }];
      refuse(refusal(429));
      await expect(sending).rejects.toMatchObject({ status: 429 });
      expect(stored.map(({ body, requestId }) => [body, requestId])).toEqual([other ? ["Another", "other"] : ["Monday", null]]);
    }
  });

  it("never sends a text that was erased, and what follows it is another comment", async () => {
    const composer = start();
    fate = ["before", 503];
    composer.open(reply);
    composer.type("Wrong");
    await failing(composer);
    composer.type(" ");
    composer.type("Right");
    await failing(composer);
    await composer.send();
    expect(visible()).toEqual(["Right"]);
    expect(sentIds()).toEqual(["request-1", "request-2", "request-2"]);
  });

  it("keeps the new text when only the change fails", async () => {
    const composer = start();
    fate = ["after"];
    composer.open(reply);
    composer.type("Old");
    await failing(composer);
    composer.type("New");
    outbox.send.mockImplementationOnce(outbox.send.getMockImplementation()!).mockRejectedValueOnce(refusal(409));
    await failing(composer);
    expect(stored).toMatchObject([{ kind: "edit", messageId: "m-1", revision: 1, body: "New" }]);
    expect(composer.getState().target).toMatchObject({ kind: "edit", message: { id: "m-1" } });
    await composer.send();
    expect(visible()).toEqual(["New"]);
    expect(stored).toEqual([]);
  });

  it("asks before it replaces what another tab made of the comment", async () => {
    const composer = start();
    fate = ["after"];
    composer.open(comment());
    composer.type("Old");
    await failing(composer);
    const [[id, first]] = posts, newer = { ...first, ...message("From another tab"), id: first.id, revision: 2 };
    posts.set(id, newer);
    outbox.latest.mockResolvedValue(newer);
    composer.type("New");
    await failing(composer);
    expect(visible()).toEqual(["From another tab"]);
    expect(composer.getState()).toMatchObject({ conflict: { revision: 2 }, text: { body: "New" } });
    composer.acceptConflict();
    await composer.send();
    expect(visible()).toEqual(["New"]);
  });

  it("does not bring back a comment that was deleted meanwhile, but sends new words", async () => {
    const composer = start(), remove = () => { for (const [id, old] of posts) posts.set(id, { ...old, content: { state: "deleted" } } as CommentMessage); };
    fate = ["after"];
    composer.open(comment());
    composer.type("Gone");
    await failing(composer);
    remove();
    await composer.send();
    expect(visible()).toEqual([null]);
    fate = ["after"];
    composer.open(comment());
    composer.type("Gone too");
    await failing(composer);
    remove();
    composer.type("Something else");
    await composer.send();
    expect(visible()).toEqual([null, null, "Something else"]);
  });

  it("leaves another draft for that comment alone", async () => {
    const composer = start();
    fate = ["after"];
    composer.open(comment());
    composer.type("Old");
    await failing(composer);
    const [first] = posts.values(), edit: Target = { kind: "edit", thread: { ...thread(), messages: { items: [first] } } as CommentThreadDetail, message: first };
    composer.open(edit);
    composer.type("Written for the edit");
    composer.open(comment());
    composer.type("New");
    fate = [undefined as never, "before"];
    await failing(composer);
    expect(stored.map(({ kind, body }) => [kind, body]).sort()).toEqual([["create", "New"], ["edit", "Written for the edit"]]);
    await composer.send();
    expect(visible()).toEqual(["New"]);
    expect(stored).toMatchObject([{ kind: "edit", body: "Written for the edit" }]);
  });

  it("takes an edit whose answer got lost as done", async () => {
    const composer = start();
    fate = ["after", undefined as never, "after"];
    composer.open(comment());
    composer.type("Old");
    await failing(composer);
    composer.type("New");
    await failing(composer);
    outbox.latest.mockResolvedValue([...posts.values()][0]);
    await composer.send();
    expect(visible()).toEqual(["New"]);
    expect(composer.getState()).toMatchObject({ target: null, conflict: null });
  });
});

describe("coming back", () => {
  function leaveBehind() {
    const composer = start();
    composer.open(comment());
    composer.type("Comment");
    composer.open(edit);
    composer.type("Changed");
    composer.stop();
  }

  it("brings back the last text once, at the revision it began with", async () => {
    leaveBehind();
    source.thread.mockResolvedValue(thread("Somebody else's", 5));
    const composer = start();
    expect(composer.getState()).toMatchObject({ drafts: null, restoring: true });
    expect(await composer.restore(anywhere, source, "ada")).toMatchObject({ kind: "edit" });
    expect(composer.getState()).toMatchObject({ restoring: false, saved: true, text: { body: "Changed" }, target: { message: { revision: 1 } } });
    composer.leave();
    expect(await composer.restore(anywhere, source, "ada")).toBeNull();
    expect(composer.getState()).toMatchObject({ target: null, drafts: [{}, {}] });
  });

  it("offers a draft that may not be opened, but does not open it", async () => {
    leaveBehind();
    source.thread.mockResolvedValue(thread("Posted", 1, false));
    let composer = start();
    expect(await composer.restore(anywhere, source, "ada")).toBeNull();
    expect(composer.getState()).toMatchObject({ restoring: false, target: null, drafts: [{}, {}] });
    source.access.mockResolvedValue({ canCreate: true, userId: "ben" });
    composer = start();
    expect(await composer.restore(draft => draft.kind === "create", source, "ada")).toBeNull();
    source.access.mockRejectedValue(refusal(503));
    composer = start();
    expect(await composer.restore(draft => draft.kind === "create", source, "ada")).toBeNull();
    expect(stored).toHaveLength(2);
  });

  it("does not interrupt a reader who started something else meanwhile", async () => {
    leaveBehind();
    const composer = start();
    const restoring = composer.restore(anywhere, source, "ada");
    composer.open(reply);
    composer.type("Now this");
    expect(await restoring).toBeNull();
    expect(composer.getState()).toMatchObject({ target: { kind: "reply" }, text: { body: "Now this" } });
  });

  it("keeps nothing for a guest", async () => {
    const composer = createComposer({ store: null, outbox, newId: () => "id", clock: { now: () => 1, after: () => () => {} } });
    composer.open(reply);
    composer.type("Text");
    expect(composer.save()).toBe(true);
    expect(composer.getState().saved).toBe(false);
    expect(await composer.restore(anywhere, source, null)).toBeNull();
    expect(composer.getState().drafts).toEqual([]);
  });
});
