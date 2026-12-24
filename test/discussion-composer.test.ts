import { beforeEach, describe, expect, it, vi } from "vitest";
import { COMMENT_LIMITS, type CommentAttachment, type CommentMessage, type CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { createComposer, type Target } from "@reslope/ui/comments/core/composer";
import type { Draft } from "@reslope/ui/comments/core/drafts";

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
  outbox.send.mockResolvedValue(null);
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
    composer.code(0, 2);
    expect(composer.getState().text).toMatchObject({ body: "`Hi`. Ask @Ben  now", mentions: [{ userId: "ben", start: 10, end: 14 }] });
    composer.type("`Hi`. Ask @Bn  now");
    composer.save();
    expect(stored[0].mentions).toEqual([]);
  });

  it("refuses to grow past the longest comment", () => {
    const composer = start();
    composer.open(reply);
    composer.type("x".repeat(COMMENT_LIMITS.body - 1));
    expect(composer.code(0, 1)).toBe(false);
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

  it("stores an accepted image with the draft and starts a new request", async () => {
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
    expect(stored).toMatchObject([{ body: "See this", attachments: [{ id: "new" }], requestId: null }]);
  });

  it("tries a refused image again and never adds one that was removed", async () => {
    const composer = start();
    composer.open(comment());
    composer.addImages([file("one.png"), file("two.png")]);
    uploads[0].refuse("image_too_large");
    uploads[1].refuse("anything else");
    await settled();
    const [one, two] = composer.getState().uploads;
    expect([one.problem, two.problem]).toEqual(["image_too_large", "failed"]);
    composer.retryUpload(one.id);
    composer.cancelUpload(two.id);
    expect(composer.getState().uploads).toMatchObject([{ name: "one.png", problem: null }]);
    composer.cancelUpload(one.id);
    uploads[2].accept(image("late"));
    await settled();
    expect(composer.getState()).toMatchObject({ uploads: [], text: { images: [] } });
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
    let accept = (_: CommentThreadDetail) => {};
    outbox.send.mockImplementation(() => new Promise(resolve => { accept = resolve; }));
    composer.open(comment());
    composer.type("Send me");
    const first = composer.send();
    expect(stored).toMatchObject([{ body: "Send me", requestId: "request-1" }]);
    expect(await composer.send()).toBeUndefined();
    expect(composer.open(reply)).toBe(false);
    accept(opened);
    expect(await first).toBe(opened);
    expect(outbox.send).toHaveBeenCalledOnce();
    expect(composer.getState()).toMatchObject({ target: null, sending: false, drafts: null });
    expect(stored).toEqual([]);
  });

  it("repeats the same request until the text changes, also after a reload", async () => {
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
    expect(sentIds()).toEqual(["request-1", "request-1", "request-1", "request-2"]);
  });

  it("drops the stored draft when the reader left before the answer", async () => {
    const composer = start();
    let accept = () => {};
    outbox.send.mockImplementation(() => new Promise<null>(resolve => { accept = () => resolve(null); }));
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
