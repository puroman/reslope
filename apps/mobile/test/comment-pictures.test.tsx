import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { CommentAnchor, CommentAttachment } from "@reslope/contracts/discussions/contracts";
import type { Text } from "@reslope/ui/comments/core/composer";
import type { Draft } from "@reslope/ui/comments/core/drafts";
import { File as PhoneFile } from "expo-file-system";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Dimensions } from "react-native";
import { accountsNow, loadAccounts, signOut } from "../src/accounts.ts";
import { connections } from "../src/connections.ts";
import type { CommentServer } from "../src/data.ts";
import { chooserOf, clearPictures, picturesOf, pictureToSend, type Picture } from "../src/pictures.ts";
import { sampleComments } from "../src/samples/comments.ts";
import { createComments, phoneClock } from "../src/screens/comments.ts";
import { ReplyField } from "../src/screens/reply-field.tsx";
import { press } from "./press.ts";

const settle = (ms = 10) => act(() => new Promise(done => setTimeout(done, ms)));
const refusal = (status: number, more = {}) => Object.assign(new Error("Refused"), { status, ...more });
const scope = { siteId: "report", versionId: "v4", entry: { kind: "main" } } as const, whole: CommentAnchor = { kind: "document", schemaVersion: 1, filePath: "index.html" };
const image = (id: string): CommentAttachment => ({ id, name: `${id}.png`, mimeType: "image/png", byteSize: 3, width: 4, height: 5 });
const draft = (body: string, more: Partial<Draft> = {}): Draft => ({ kind: "create", scope, anchor: whole, body, requestId: null, updatedAt: Date.now(), ...more });

describe("pictures in a comment that is not sent yet", () => {
  let comments: ReturnType<typeof createComments>, leave: () => void, did: string[], sent: Text[], server: CommentServer, drafts: Draft[], full: boolean, root: Root | undefined;
  /** The uploads that wait for the server's answer. */
  let coming: { name: string; signal: AbortSignal; answer(is?: CommentAttachment | Error): Promise<void> }[];
  const picture = (name: string, type = "image/png") => Object.assign(new File(["abc"], `${name}.png`, { type }), { uri: `file:///${name}`, drop() { did.push(`drop ${name}`); } }) as Picture;
  async function open(change: Partial<CommentServer> = {}) {
    const sample = sampleComments();
    server = { ...sample, drafts: () => ({ read: () => drafts, write(next) { if (full) throw new Error("No space"); drafts = next; } }),
      upload: ({ versionId, entry }, { name }, signal) => new Promise((done, fail) => {
        did.push(`upload ${name} ${versionId} ${entry.kind}`);
        coming.push({ name, signal, answer: async (is = image(name.split(".")[0]!)) => { if (is instanceof Error) fail(is); else done({ image: is, resized: false }); await settle(); } });
      }),
      forget: async id => { did.push(`forget ${id}`); throw refusal(404); },
      create(target, text, id) { sent.push(text); return sample.create(target, text, id); }, send(target, text, id) { sent.push(text); return sample.send(target, text, id); }, ...change };
    comments = createComments(() => server, "v4", phoneClock);
    const end = comments.start();
    leave = () => { end(); leave = () => {}; };
    await settle();
    comments.look(true);
    await settle();
  }
  const fresh = () => comments.now().fresh!, kept = () => drafts.map(({ body, attachments = [] }) => [body, ...attachments.map(({ id }) => id)]);
  const said = () => comments.now().said?.text;
  beforeEach(() => { [did, sent, drafts, full, coming, root] = [[], [], [], false, [], undefined]; });
  afterEach(async () => {
    await act(async () => root?.unmount());
    document.body.replaceChildren();
    leave();
  });

  it("go to the server at once, and only what it calls them stays in the draft. Their files go when the artifact is left", async () => {
    await open();
    fresh().type("See this");
    fresh().addImages([picture("one"), picture("two")]);
    assert.deepEqual([did, fresh().getState().uploading], [["upload one.png v4 main", "upload two.png v4 main"], true]);
    await coming[1]!.answer();
    await coming[0]!.answer();
    assert.deepEqual([did.slice(2), kept()], [[], [["See this", "one", "two"]]]);
    leave();
    assert.deepEqual(did.slice(2), ["drop two", "drop one"]);
    await open();
    assert.deepEqual(fresh().getState().text.images.map(({ id }) => id), ["one", "two"]);
    await comments.send(fresh());
    assert.deepEqual([sent[0]!.images.map(({ id }) => id), kept(), did.some(each => each.startsWith("forget"))], [["one", "two"], [], false]);
  });

  it("stay on the phone for another try after a no, and not once the person takes them away", async () => {
    await open();
    fresh().addImages([picture("one"), picture("two")]);
    await coming[0]!.answer(refusal(429, { code: "image_limit" }));
    await coming[1]!.answer(new Error("No route"));
    assert.deepEqual(fresh().getState().uploads.map(({ problem }) => problem), ["image_limit", "failed"]);
    assert.equal(did.length, 2);
    const [one, two] = fresh().getState().uploads;
    fresh().retryUpload(one!.id);
    await coming[2]!.answer();
    fresh().cancelUpload(two!.id);
    assert.deepEqual([did.slice(2), fresh().getState().uploads, kept()], [["upload one.png v4 main", "drop two"], [], [["", "one"]]]);
    fresh().removeImage(image("one"));
    assert.deepEqual([did.at(-1), kept()], ["forget one", []]);
  });

  it("are given up when the artifact is left while they are on their way, without the text", async () => {
    await open();
    fresh().type("See this");
    fresh().addImages([picture("one")]);
    leave();
    assert.deepEqual([coming[0]!.signal.aborted, did.at(-1), kept()], [true, "drop one", [["See this"]]]);
    await coming[0]!.answer();
    assert.deepEqual(kept(), [["See this"]]);
  });

  it("are deleted on the server with the draft that has them, also those of an earlier wording, and the person hears nothing of it", async () => {
    drafts = [draft("In the field"), draft("Waits", { kind: "reply", anchor: undefined, threadId: "split", updatedAt: Date.now() - 5, attachments: [image("a"), image("b")], requestId: crypto.randomUUID(), sent: { body: "Before", attachments: [image("b"), image("c")] } })];
    await open();
    const [waits] = comments.now().begun!;
    full = true;
    comments.discard(waits!);
    assert.deepEqual([did, said()], [[], "Could not save the change."]);
    full = false;
    comments.discard(waits!);
    await settle();
    assert.deepEqual([did, kept(), said()], [["forget a", "forget b", "forget c"], [["In the field"]], "Could not save the change."]);
  });

  it("are deleted there with what is in the field too", async () => {
    drafts = [draft("In the field", { attachments: [image("a")] })];
    await open();
    await comments.decide(fresh(), false);
    assert.deepEqual([did, kept()], [["forget a"], []]);
  });

  it("wait with their text for the version that they were given to", async () => {
    const old = { ...scope, versionId: "v3" };
    drafts = [draft("With one", { scope: old, attachments: [image("a")] }), draft("Without", { scope: { ...scope, versionId: "v2" }, updatedAt: Date.now() - 5 })];
    await open();
    assert.deepEqual([fresh().getState().text.body, comments.now().begun!.map(({ body }) => body)], ["Without", ["With one"]]);
    fresh().discard();
    const visited: string[] = [];
    await comments.resume(comments.now().begun![0]!, async ({ scope: { versionId } }) => { visited.push(versionId); return undefined; });
    assert.deepEqual([visited, kept()], [["v3"], [["With one", "a"]]]);
    await comments.resume(comments.now().begun![0]!, async () => ({ reason: "missing" }));
    assert.deepEqual([fresh().getState().text.body, fresh().getState().text.images, said()], ["With one", [], "That version is gone. Your comment is about the whole artifact now. Add its pictures again."]);
  });

  it("lose nothing on their way: the field stays with them", async () => {
    drafts = [draft("Waits", { anchor: { ...whole, kind: "html", selector: "h1", quote: { exact: "Title" }, viewport: { width: 1, height: 1 } }, updatedAt: Date.now() - 5 }), draft("In the field")];
    await open();
    fresh().addImages([picture("one")]);
    const [waits] = comments.now().begun!, wait = "Wait until the pictures are uploaded.";
    assert.deepEqual([comments.moves(fresh()), comments.place(whole), comments.place(whole, true)], [false, false, false]);
    comments.discard(waits!);
    assert.equal(said(), wait);
    comments.hush();
    await comments.resume(waits!);
    assert.deepEqual([said(), coming[0]!.signal.aborted, kept().length], [wait, false, 2]);
    await coming[0]!.answer();
    assert.deepEqual([comments.moves(fresh()), fresh().getState().text.body, kept().find(([body]) => body === "In the field")], [true, "In the field", ["In the field", "one"]]);
  });

  it("keep the place that they are about when the comments are closed, also on their way", async () => {
    await open();
    comments.place({ ...whole, kind: "html", selector: "h1", quote: { exact: "Title" }, viewport: { width: 1, height: 1 } });
    fresh().addImages([picture("one")]);
    comments.look(false);
    assert.equal(coming[0]!.signal.aborted, false);
    await coming[0]!.answer();
    comments.look(true);
    comments.look(false);
    comments.look(true);
    const { target, text } = fresh().getState();
    assert.deepEqual([target?.kind === "create" && target.anchor.kind, text.images.map(({ id }) => id)], ["html", ["one"]]);
  });

  it("stay with the request that had them if its answer was lost, and the later ones with the new wording", async () => {
    let has = false;
    await open({ async create(_target, { body, images }) {
      if (!has) { has = true; throw new Error("No route"); }
      const thread = await sampleComments().thread("split"), [first] = thread.messages.items;
      return { ...thread, messages: { ...thread.messages, items: [{ ...first!, content: { state: "visible", body, format: "lightweight" }, attachments: images }] } };
    }, async send() { throw new Error("No route"); } });
    fresh().type("See this");
    fresh().addImages([picture("one")]);
    await coming[0]!.answer();
    await comments.send(fresh());
    fresh().addImages([picture("two")]);
    await coming[1]!.answer();
    await comments.send(fresh());
    assert.deepEqual(drafts.map(({ kind, attachments, sent }) => [kind, attachments?.map(({ id }) => id), sent?.attachments?.map(({ id }) => id)]), [["create", ["one", "two"], ["one"]]]);
  });

  it("are a change of their own in a comment that is there already", async () => {
    await open();
    comments.choose(comments.now().open!, comments.now().open!.getState().rows.find(({ thread }) => thread.id === "split")!);
    await settle();
    const thread = comments.now().open!.getState().selected!, own = thread.messages.items.find(({ authorUserId }) => authorUserId === "alex")!, composer = comments.now().composer!;
    composer.addImages([picture("late")]);
    comments.edit(own);
    assert.deepEqual([composer.getState().target!.kind, said()], ["reply", "Wait until the pictures are uploaded."]);
    composer.cancelUpload(composer.getState().uploads[0]!.id);
    comments.edit(own);
    composer.addImages([picture("one")]);
    await coming[1]!.answer();
    await comments.send(composer);
    assert.deepEqual(sent.map(({ images }) => images.map(({ id }) => id)), [["one"]]);
  });

  describe("that is sent while they are on their way", () => {
    const thread = async (id = "split") => {
      comments.choose(comments.now().open!, comments.now().open!.getState().rows.find(each => each.thread.id === id)!);
      await settle();
      return comments.now().composer!;
    };
    /** The person writes this with two pictures, and sends it before they are there. */
    async function hurry(composer = fresh()) {
      composer.type("See this");
      composer.addImages([picture("one"), picture("two")]);
      await comments.send(composer);
      return composer;
    }
    const away = (is: boolean) => { Object.defineProperty(document, "visibilityState", { configurable: true, value: is ? "hidden" : "visible" }); document.dispatchEvent(new window.Event("visibilitychange")); };
    const went = () => sent.map(({ body, images }) => [body, ...images.map(({ id }) => id)]);

    it("go with it by themselves once the last one is there, and only once", async () => {
      await open();
      const composer = await hurry();
      await comments.send(composer);
      assert.deepEqual([went(), comments.waits(composer)], [[], true]);
      await coming[0]!.answer();
      assert.deepEqual([went(), comments.waits(composer)], [[], true]);
      await coming[1]!.answer();
      await comments.send(composer);
      assert.deepEqual([went(), kept(), comments.waits(composer), said()], [[["See this", "one", "two"]], [], false, undefined]);
    });

    it("keep it here if one of them fails, until the person tries again and sends it", async () => {
      await open();
      const composer = await hurry();
      await coming[0]!.answer(new Error("No route"));
      assert.equal(comments.waits(composer), false);
      await coming[1]!.answer();
      await comments.send(composer);
      assert.deepEqual([went(), kept()], [[], [["See this", "two"]]]);
      composer.retryUpload(composer.getState().uploads[0]!.id);
      await comments.send(composer);
      await coming[2]!.answer();
      assert.deepEqual([went(), kept()], [[["See this", "one", "two"]], []]);
    });

    it("go without one that the person takes away meanwhile", async () => {
      await open();
      const composer = await hurry();
      await coming[0]!.answer();
      composer.cancelUpload(composer.getState().uploads[0]!.id);
      await settle();
      assert.deepEqual([went(), kept()], [[["See this", "one"]], []]);
    });

    it("go also if the comments are closed meanwhile, or another thread is open", async () => {
      await open();
      await hurry();
      comments.look(false);
      await coming[0]!.answer();
      await coming[1]!.answer();
      assert.deepEqual([went(), kept()], [[["See this", "one", "two"]], []]);
      comments.look(true);
      await settle();
      const other = comments.now().open!.getState().rows.find(({ thread: { id } }) => id !== "split")!.thread.id, reply = await hurry(await thread());
      await thread(other);
      await coming[2]!.answer();
      await coming[3]!.answer();
      assert.deepEqual([went().length, kept(), comments.now().open!.getState().selected!.thread.id, said()], [2, [], other, undefined]);
      assert.equal(reply.getState().target, null);
    });

    it("keep it for the person who is elsewhere when one fails, and say so", async () => {
      await open();
      await hurry(await thread());
      comments.choose(comments.now().open!, null);
      await coming[0]!.answer(new Error("No route"));
      await coming[1]!.answer();
      assert.deepEqual([went(), kept(), said()], [[], [["See this", "two"]], "Your reply was not sent. It is still in its thread."]);
    });

    it("say so too if the server does not take a reply or a change after the person went elsewhere", async () => {
      await open({ async send() { throw refusal(500); } });
      const other = comments.now().open!.getState().rows.find(({ thread: { id } }) => id !== "split")!.thread.id;
      await hurry(await thread());
      await thread(other);
      await coming[0]!.answer();
      await coming[1]!.answer();
      assert.equal(said(), "Your reply was not sent. It is still in its thread.");
      const composer = await thread();
      comments.edit(comments.now().open!.getState().selected!.messages.items.find(({ authorUserId }) => authorUserId === "alex")!);
      await hurry(composer);
      comments.choose(comments.now().open!, null);
      await coming[2]!.answer();
      await coming[3]!.answer();
      assert.equal(said(), "Your change was not saved. It is still in its thread.");
    });

    it("stay with the text, which does not go, when the artifact is left", async () => {
      await open();
      await hurry();
      await coming[0]!.answer();
      leave();
      await coming[1]!.answer();
      assert.deepEqual([went(), kept(), coming[1]!.signal.aborted], [[], [["See this", "one"]], true]);
      await open();
      await settle();
      assert.deepEqual([went(), fresh().getState().text.body, comments.waits(fresh())], [[], "See this", false]);
    });

    it("go once when the app was away meanwhile, and what is there is kept if the system ends it", async () => {
      await open();
      await hurry();
      await coming[0]!.answer();
      away(true);
      assert.deepEqual(kept(), [["See this", "one"]]);
      await coming[1]!.answer();
      away(false);
      await settle();
      assert.deepEqual([went(), kept()], [[["See this", "one", "two"]], []]);
    });

    it("let another change of the list end first", async () => {
      let end = () => {};
      await open({ setStatus: () => new Promise((_, fail) => { end = () => fail(refusal(500)); }) });
      const composer = await hurry(), list = comments.now().open!, change = comments.end(list, list.getState().rows[0]!, true);
      await coming[0]!.answer();
      await coming[1]!.answer();
      assert.deepEqual([went(), comments.waits(composer), comments.moves(composer), comments.place(whole)], [[], true, false, false]);
      await comments.resume(draft("Other"));
      assert.deepEqual([said(), composer.getState().text.body], ["Wait until the pictures are uploaded.", "See this"]);
      end();
      await change;
      await settle();
      assert.deepEqual([went(), kept()], [[["See this", "one", "two"]], []]);
    });

    it("go no more once the person takes the edit back, and not if nobody is signed in", async () => {
      await open();
      const composer = await thread(), own = comments.now().open!.getState().selected!.messages.items.find(({ authorUserId }) => authorUserId === "alex")!;
      comments.edit(own);
      await hurry(composer);
      const back = comments.decide(composer, false);
      assert.equal(comments.now().open!.getState().busy, false);
      await back;
      await coming[0]!.answer();
      await coming[1]!.answer();
      assert.deepEqual([went(), comments.waits(composer)], [[], false]);
      comments.choose(comments.now().open!, null);
      await hurry();
      await coming[2]!.answer(refusal(401));
      await coming[3]!.answer();
      assert.deepEqual([went(), kept()], [[], [["See this"]]]);
    });
  });

  it("are shown from the phone until the comment is sent or the person takes them away, and then they are not there any more", async () => {
    const chosen = [picture("one"), picture("two"), picture("three")], asked: string[] = [];
    await open({ choose: async most => { asked.push(`choose ${most}`); return chosen; }, picture: async id => { asked.push(id); return "data:"; } });
    const address = (id: string) => comments.addressOf(id, new AbortController().signal), ids = () => fresh().getState().uploads.map(({ id }) => id);
    assert.equal(await comments.add(fresh()), 0);
    assert.deepEqual(ids().map(comments.sentFrom), ["file:///one", "file:///two", "file:///three"]);
    const [first] = ids();
    await coming[0]!.answer();
    assert.deepEqual([comments.sentFrom(first!), await address("one")], [undefined, "file:///one"]);
    fresh().removeImage(image("one"));
    assert.deepEqual([did.slice(3), await address("one")], [["drop one", "forget one"], "data:"]);
    await coming[1]!.answer();
    const [last] = ids();
    fresh().cancelUpload(last!);
    await coming[2]!.answer();
    assert.deepEqual([comments.sentFrom(last!), await address("three")], [undefined, "data:"]);
    await comments.send(fresh());
    assert.deepEqual([did.slice(5), await address("two"), asked], [["drop three", "drop two"], "data:", ["choose 4", "one", "three", "two"]]);
  });

  it("are not added once the artifact is left or the comment has gone, and one that is too many or no picture never", async () => {
    let give: (chosen: (Picture | undefined)[]) => void = () => {};
    const asked: number[] = [];
    await open({ choose: most => { asked.push(most); return new Promise(done => { give = done; }); } });
    let count = comments.add(fresh());
    give([picture("one"), undefined, picture("two", "image/gif")]);
    assert.deepEqual([await count, did], [2, ["upload one.png v4 main", "drop two"]]);
    await coming[0]!.answer();
    count = comments.add(fresh());
    give(["a", "b", "c", "d"].map(name => picture(name)));
    assert.equal(await count, 1);
    assert.deepEqual([asked, did.at(-1), fresh().getState().uploads.length], [[4, 3], "drop d", 3]);
    const composer = fresh();
    fresh().getState().uploads.forEach(({ id }) => composer.cancelUpload(id));
    count = comments.add(composer);
    await comments.send(composer);
    give([picture("late")]);
    assert.deepEqual([await count, did.at(-1)], [0, "drop late"]);
    let end = () => {};
    server.create = () => new Promise((_, fail) => { end = () => fail(new Error("No route")); });
    fresh().type("On its way");
    count = comments.add(fresh());
    const going = comments.send(fresh());
    give([picture("while sending")]);
    assert.deepEqual([await count, did.at(-1)], [0, "drop while sending"]);
    end();
    await going;
    count = comments.add(fresh());
    leave();
    give([picture("later")]);
    assert.deepEqual([await count, did.at(-1), coming.length], [0, "drop later", 4]);
  });

  it("end the reading if nobody is signed in any more", async () => {
    await open();
    fresh().addImages([picture("one")]);
    await coming[0]!.answer(refusal(401));
    assert.equal(comments.now().canRead, false);
  });

  describe("in the field", () => {
    const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=button]")].find(each => each.getAttribute("aria-label") === name), off = () => (button("Send") as HTMLButtonElement).getAttribute("aria-disabled") === "true" || (button("Send") as HTMLButtonElement).disabled;
    function put(text: string) {
      const field = document.querySelector("textarea")!;
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
      field.dispatchEvent(new window.Event("input", { bubbles: true }));
    }
    const type = (text: string) => act(async () => put(text));
    async function draw() {
      root = createRoot(document.body.appendChild(document.createElement("main")));
      await act(async () => root!.render(<ReplyField comments={comments} composer={fresh()} may feed={comments.now().open!} />));
    }

    it("are enough for a comment, once the server has them, and stay when the text is erased", async () => {
      await open();
      await draw();
      assert.equal(off(), true);
      await act(async () => fresh().addImages([picture("one")]));
      await act(async () => fresh().type("With words"));
      await act(async () => fresh().type(""));
      await coming[0]!.answer();
      assert.equal(off(), false);
      await type("A");
      await type("");
      assert.deepEqual(fresh().getState().text.images.map(({ id }) => id), ["one"]);
      await press(() => button("Send"));
      assert.deepEqual(sent.map(({ body, images }) => [body, images.length]), [["", 1]]);
    });

    it("hold the text while it waits for them, and let nothing go while one has failed", async () => {
      await open();
      await draw();
      await act(async () => { fresh().addImages([picture("one")]); fresh().type("See this"); });
      await act(async () => {
        void comments.send(fresh());
        // An iPhone corrects the last word at the tap.
        put("See thus");
      });
      const wait = button("Sending when the pictures are there")!;
      assert.deepEqual([wait.getAttribute("aria-busy"), button("Send")], ["true", undefined]);
      await type("Other words");
      assert.equal(fresh().getState().text.body, "See this");
      await coming[0]!.answer(new Error("No route"));
      assert.equal(off(), true);
      await type("See that");
      assert.deepEqual([fresh().getState().text.body, off()], ["See that", true]);
      await act(async () => fresh().retryUpload(fresh().getState().uploads[0]!.id));
      assert.equal(off(), false);
      await coming[1]!.answer(new Error("No route"));
      await act(async () => fresh().cancelUpload(fresh().getState().uploads[0]!.id));
      assert.equal(off(), false);
      await press(() => button("Send"));
      assert.deepEqual(sent.map(({ body, images }) => [body, images.length]), [["See that", 0]]);
    });

    const named = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=button], [role=img]")].filter(each => each.getAttribute("aria-label") === name), text = () => document.body.textContent!;

    it("are chosen with a button, stand in a row and can be tried again or taken away", async () => {
      let chosen: (Picture | undefined)[] = [picture("one"), picture("two")];
      const asked: number[] = [];
      await open({ choose: async most => { asked.push(most); return chosen; } });
      await draw();
      await press(() => button("Add pictures"));
      assert.deepEqual([named("Picture, Loading…").length, named("Remove picture").length, off()], [2, 2, false]);
      await coming[0]!.answer();
      await coming[1]!.answer(new Error("No route"));
      assert.deepEqual([named("Picture").length, named("Picture, Try again").length, off()], [1, 1, true]);
      await press(() => button("Picture, Try again"));
      await coming[2]!.answer();
      assert.deepEqual([named("Picture").length, off()], [2, false]);
      chosen = [picture("three"), undefined, picture("four")];
      await press(() => button("Add pictures"));
      assert.match(text(), /This picture can’t be read, so it was not added\./);
      const most = button("Add pictures. A comment can have 4 pictures.")!;
      assert.deepEqual([asked, most.getAttribute("aria-disabled")], [[4, 2], "true"]);
      await press(() => named("Remove picture")[3]);
      chosen = [undefined, undefined];
      await press(() => button("Add pictures"));
      assert.match(text(), /2 pictures can’t be read, so they were not added\./);
      chosen = [picture("five")];
      await press(() => button("Add pictures"));
      assert.match(text(), /A comment can have 4 pictures\./);
      assert.doesNotMatch(text(), /can’t be read/);
    });

    it("keep the order in which they were chosen, whichever is there first, and are sent in it", async () => {
      await open({ choose: async () => [picture("one"), picture("two"), picture("three")] });
      await draw();
      await press(() => button("Add pictures"));
      const row = () => [...document.querySelectorAll("[aria-label^='Picture']")].map(each => each.getAttribute("aria-label")!.replace(/^Picture,? ?/, "") || "there");
      await coming[2]!.answer();
      await coming[0]!.answer(new Error("No route"));
      assert.deepEqual(row(), ["Try again", "Loading…", "there"]);
      await coming[1]!.answer();
      assert.deepEqual(row(), ["Try again", "there", "there"]);
      await press(() => button("Picture, Try again"));
      await coming[3]!.answer();
      assert.deepEqual(row(), ["there", "there", "there"]);
      await press(() => button("Send"));
      assert.deepEqual(sent.map(({ images }) => images.map(({ id }) => id)), [["one", "two", "three"]]);
    });

    it("say so if the list of photos does not open, and have no button in an app without one", async () => {
      await open({ choose: async () => { throw new Error("No list"); } });
      await draw();
      await press(() => button("Add pictures"));
      assert.match(text(), /This picture can’t be read/);
      assert.equal(button("Add pictures")!.getAttribute("aria-disabled"), null);
      await act(async () => root!.unmount());
      root = undefined;
      leave();
      await open({ choose: undefined });
      await draw();
      assert.equal(button("Add pictures"), undefined);
    });

    it("can be gone before the comment is sent: then the person puts another in that place", async () => {
      drafts = [draft("See this", { attachments: [image("a"), image("old"), image("dark"), image("b")] })];
      const failing = new Set(["dark"]);
      await open({ choose: async most => most === 1 ? [picture("new")] : [], picture: async id => { if (id === "old") throw refusal(404); if (failing.has(id)) throw new Error("No route"); return "data:image/png;base64,"; } });
      await draw();
      await settle();
      assert.deepEqual([named("Picture").length, named("Picture, Add the picture again").length, named("Picture, Try again").length, off()], [2, 1, 1, true]);
      failing.clear();
      await press(() => button("Picture, Try again"));
      assert.deepEqual([named("Picture").length, off()], [3, true]);
      await press(() => button("Picture, Add the picture again"));
      await coming[0]!.answer();
      assert.deepEqual([fresh().getState().text.images.map(({ id }) => id), off(), did.at(-1)], [["a", "dark", "b", "new"], false, "upload new.png v4 main"]);
      assert.ok(did.includes("forget old"));
      await act(async () => document.querySelector("img")!.dispatchEvent(new window.Event("error")));
      assert.deepEqual([named("Picture, Try again").length, off()], [1, false]);
      await press(() => button("Send"));
      assert.deepEqual(sent.map(({ images }) => images.length), [4]);
    });

    it("give the text the whole width when it is large", async t => {
      const screen = Dimensions.get("window"), { fontScale } = screen, wide = () => document.querySelector("textarea")!.parentElement!.getAttribute("data-class")!.includes("flex-wrap");
      t.after(() => { screen.fontScale = fontScale; });
      await open({ choose: async () => [] });
      await draw();
      assert.equal(wide(), false);
      await act(async () => root!.unmount());
      screen.fontScale = 2;
      await draw();
      assert.equal(wide(), true);
    });

    it("can be gone from the server, which it says until the person takes them away, also for a comment begun in another version", async () => {
      for (const at of [scope, { ...scope, versionId: "v3" }]) {
        const asked: string[] = [];
        drafts = [draft("See this", { scope: at, attachments: [image("a"), image("c")], ...(at !== scope && { requestId: crypto.randomUUID() }) })];
        await open({ async create({ scope: { versionId } }, { images }) {
          asked.push(`${versionId} ${images.length}`);
          if (versionId !== "v4") throw refusal(404);
          if (images.some(({ id }) => id === "a")) throw refusal(409, { reason: "image_unavailable" });
          return sampleComments().thread("split");
        }, picture: async id => { if (id === "a" && asked.length) throw refusal(404); return "data:image/png;base64,"; } });
        await draw();
        await press(() => button("Send"));
        const line = /A picture is not on the server any more\. Remove it and add it again\./, tries = asked.length;
        assert.match(document.body.textContent!, line);
        assert.equal(named("Picture, Add the picture again").length, 1);
        await act(async () => { fresh().type("See this here"); fresh().addImages([picture("b")]); });
        await coming.at(-1)!.answer();
        assert.match(document.body.textContent!, line);
        assert.equal(off(), true);
        await comments.send(fresh());
        assert.equal(asked.length, tries);
        await act(async () => fresh().removeImage(image("b")));
        await act(async () => fresh().removeImage(image("a")));
        assert.doesNotMatch(document.body.textContent!, /A picture is not/);
        await press(() => button("Send"));
        assert.deepEqual([asked.at(-1), kept()], ["v4 1", []]);
        await act(async () => root!.unmount());
        root = undefined;
        document.body.replaceChildren();
        leave();
      }
    });
  });
});

describe("the files of pictures", () => {
  const real = phone.fetch;
  afterEach(() => { phone.fetch = real; phone.files.clear(); phone.stuck = false; });

  it("come from the phone's own list of photos, anew and without the name they had there", async t => {
    const asked: [number, string][] = [];
    t.after(() => { delete phone.native.PhotoPicker; });
    assert.equal(chooserOf("one"), undefined);
    phone.native.PhotoPicker = { choose: async (...given: [number, string]) => { asked.push(given); return [{ file: "1", size: 3, type: "image/png" }, null, { file: "2", size: 4, type: "image/jpeg" }]; } };
    const [png, none, jpeg] = await chooserOf("one")!(3);
    assert.deepEqual([asked, none], [[[3, picturesOf("one").uri]], undefined]);
    assert.deepEqual([png, jpeg].map(each => [each!.name, each!.size, each!.type, each!.uri]), [["photo.png", 3, "image/png", `${picturesOf("one").uri}1`], ["photo.jpg", 4, "image/jpeg", `${picturesOf("one").uri}2`]]);
  });

  it("are read when they are sent, and go with `drop`, when their account leaves, and at the start", async () => {
    phone.fetch = async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    const add = async (name: string) => (await connections.add({ baseUrl: "https://team.example.test", allowInsecureHttp: false, label: "Team", account: { subject: name, email: `${name}@example.test` } }, { accessToken: name, refreshToken: name })).id;
    const [alex, sam] = [await add("alex"), await add("sam")], put = (id: string, name: string) => { const file = new PhoneFile(picturesOf(id), name); file.writeSync("abc"); return file; };
    const there = () => [...phone.files.keys()].filter(name => name.includes("pictures")).map(name => name.split("/").at(-1));
    await loadAccounts();
    const one = pictureToSend(put(alex, "one"), { name: "one.jpg", size: 3, type: "image/jpeg" });
    put(alex, "two");
    put(sam, "three");
    assert.deepEqual([one.name, one.size, one.type], ["one.jpg", 3, "image/jpeg"]);
    one.drop();
    one.drop();
    assert.deepEqual(there(), ["two", "three"]);
    await signOut(alex);
    assert.deepEqual(there(), ["three"]);
    phone.stuck = true;
    clearPictures();
    phone.stuck = false;
    clearPictures();
    assert.deepEqual(there(), []);
    for (const { id } of accountsNow()!.libraries) await signOut(id);
  });
});
