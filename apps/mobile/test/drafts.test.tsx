import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { CommentMessage, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { createComposer, type Outbox } from "@reslope/ui/comments/core/composer";
import type { Draft } from "@reslope/ui/comments/core/drafts";
import { accountsNow, loadAccounts, signOut } from "../src/accounts.ts";
import { connections } from "../src/connections.ts";
import { keepCover } from "../src/covers.ts";
import type { Artifact, Library } from "../src/data.ts";
import { draftsOf } from "../src/drafts.ts";
import { rememberWord } from "../src/recents.ts";
import { sampleComments } from "../src/samples/comments.ts";
import { phoneClock } from "../src/screens/comments.ts";

const day = 24 * 60 * 60 * 1000, real = { fetch: phone.fetch, now: Date.now };
const draft = (body: string, change: Partial<Draft> = {}): Draft => ({ kind: "reply", scope: { siteId: "site", versionId: "v1", entry: { kind: "main" } }, threadId: "t1", body, requestId: null, updatedAt: Date.now(), ...change });
const add = async (name: string) => (await connections.add({ baseUrl: "https://team.example.test", allowInsecureHttp: false, label: "Team", account: { subject: name, email: `${name}@example.test` } }, { accessToken: name, refreshToken: name })).id;
const words = (id: string, person = "alex", site = "site") => draftsOf({ id }, person, site).read().map(({ body }) => body);
const write = (id: string, body: string, person = "alex", site = "site") => draftsOf({ id }, person, site).write([draft(body)]);
/** What the phone has of drafts, in any file. */
const files = () => [...phone.files].filter(([name]) => name.includes("drafts")).map(([, text]) => String(text)).join();

describe("comments that were not sent yet", () => {
  let alex: string, sam: string;
  beforeEach(async () => {
    phone.fetch = async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    [alex, sam] = [await add("alex"), await add("sam")];
    await loadAccounts();
  });
  afterEach(async () => {
    phone.locked = phone.full = false;
    Date.now = real.now;
    for (const { id } of accountsNow()!.libraries) await signOut(id);
    phone.fetch = real.fetch;
    phone.files.clear();
  });

  it("are there again for the same account, person and artifact only", () => {
    write(alex, "Mine");
    write(alex, "Of another artifact", "alex", "other");
    write(alex, "Of another person", "mei");
    write(sam, "Of another account");
    assert.deepEqual([words(alex), words(alex, "alex", "other"), words(alex, "mei"), words(sam)], [["Mine"], ["Of another artifact"], ["Of another person"], ["Of another account"]]);
    assert.deepEqual([words(alex, "sam"), words(sam, "alex", "other")], [[], []]);
    draftsOf({ id: alex }, "alex", "site").write([]);
    assert.deepEqual([words(alex), words(alex, "mei")], [[], ["Of another person"]]);
  });

  it("stay for a week, and those of 32 artifacts at most", () => {
    for (let n = 0; n < 40; n++) write(alex, `Text ${n}`, "alex", `site${n}`);
    assert.deepEqual([words(alex, "alex", "site7"), words(alex, "alex", "site8"), words(alex, "alex", "site39")], [[], ["Text 8"], ["Text 39"]]);
    for (let n = 0; n < 40; n++) draftsOf({ id: alex }, "alex", `empty${n}`).write([]);
    assert.deepEqual(words(alex, "alex", "site8"), ["Text 8"], "an emptied one takes no place");
    const now = Date.now();
    Date.now = () => now + 7 * day;
    assert.deepEqual(words(alex, "alex", "site39"), []);
    write(alex, "New");
    assert.doesNotMatch(files(), /Text/, "nothing old stays in the file");
  });

  it("start again if the file is broken, and keep the rest if the phone has no space", () => {
    write(alex, "Mine", "alex", "other");
    phone.full = true;
    assert.throws(() => write(alex, "No space"));
    phone.full = false;
    assert.deepEqual([words(alex), words(alex, "alex", "other")], [[], ["Mine"]]);
    const name = [...phone.files.keys()].find(name => /drafts-.*\.json$/.test(name))!;
    for (const text of ["{", "7", "null", '{"a":7,"b":{"at":"x"}}']) {
      phone.files.set(name, text);
      assert.deepEqual(words(alex), []);
      write(alex, "Again");
      assert.deepEqual(words(alex), ["Again"]);
    }
  });

  it("go when the account leaves the phone, also those saved during that or later, and no others", async () => {
    write(alex, "Mine");
    write(sam, "Of Sam");
    const { remove } = connections;
    connections.remove = async id => { write(alex, "During"); return remove(id); };
    try { assert.equal(await signOut(alex), true); } finally { connections.remove = remove; }
    write(alex, "After");
    assert.deepEqual([words(alex), words(sam)], [[], ["Of Sam"]]);
    assert.doesNotMatch(files(), /Mine|During|After/);
    const again = await add("alex");
    await loadAccounts();
    assert.deepEqual(words(again), []);
    write(again, "New");
    assert.deepEqual(words(again), ["New"]);
  });

  it("can be saved again if the account could not leave", async () => {
    const { remove } = connections;
    connections.remove = async () => { throw new Error("Not now"); };
    try { assert.equal(await signOut(alex), false); } finally { connections.remove = remove; }
    write(alex, "Still here");
    assert.deepEqual(words(alex), ["Still here"]);
  });

  it("cannot be saved again once the account is gone, also if the phone deletes nothing more then", async () => {
    const { remove } = connections, { files: kept } = phone, library = { id: alex } as Library;
    connections.remove = async id => {
      await remove(id);
      rememberWord(library, "revenue");
      kept.delete = name => { if (name.includes("recent-")) throw new Error("Not now"); return Map.prototype.delete.call(kept, name); };
    };
    try { assert.equal(await signOut(alex), true); } finally { connections.remove = remove; Reflect.deleteProperty(kept, "delete"); }
    assert.ok(!accountsNow()!.libraries.some(({ id }) => id === alex));
    write(alex, "After");
    assert.deepEqual([words(alex), files(), keepCover(library, { slug: "report", cover: "1.png" } as Artifact, new Uint8Array(8))], [[], "", undefined]);
  });

  it("go out under the same id after the app was ended before the answer came", async () => {
    const thread = await sampleComments().thread("split"), sent: string[] = [];
    let answer: () => Promise<{ thread: CommentThreadDetail; message: CommentMessage }> = () => new Promise(() => {});
    const outbox = { send: async (_target, { body }, id) => { sent.push(`${id} ${body}`); return answer(); } } as Partial<Outbox> as Outbox;
    const start = (id: string) => createComposer({ store: draftsOf({ id }, "alex", "report"), outbox, clock: phoneClock, newId: () => crypto.randomUUID() });
    const ended = start(alex);
    ended.open({ kind: "reply", thread });
    ended.type("On its way");
    void ended.send();
    // The app is ended here. Nothing of it is left but the file.
    const next = start(alex);
    next.open({ kind: "reply", thread });
    assert.equal(next.getState().text.body, "On its way");
    answer = async () => ({ thread, message: thread.messages.items[0]! });
    await next.send();
    assert.equal(sent.length, 2);
    assert.equal(sent[0], sent[1]);
    assert.deepEqual(words(alex, "alex", "report"), []);
  });

  it("lose only the one that was sent, if the answer comes after the person went elsewhere", async () => {
    const [thread, other] = [await sampleComments().thread("split"), await sampleComments().thread("split")];
    other.thread = { ...other.thread, id: "other" };
    let answer = () => {};
    const send = () => new Promise(done => { answer = () => done({ thread, message: thread.messages.items[0]! }); });
    const start = (id: string) => {
      const composer = createComposer({ store: draftsOf({ id }, "alex", "report"), outbox: { send } as Partial<Outbox> as Outbox, clock: phoneClock, newId: () => crypto.randomUUID() });
      composer.start(() => {});
      return composer;
    };
    const left = start(alex);
    left.open({ kind: "reply", thread });
    left.type("On its way");
    const sending = left.send();
    left.stop();
    for (const id of [alex, sam]) {
      const next = start(id);
      next.open({ kind: "reply", thread: other });
      next.type(`Written later by ${id}`);
      next.stop();
    }
    write(sam, "On its way", "alex", "report2");
    assert.deepEqual(words(alex, "alex", "report").sort(), ["On its way", `Written later by ${alex}`]);
    const back = start(alex);
    back.open({ kind: "reply", thread });
    assert.equal(back.getState().text.body, "On its way");
    answer();
    await sending;
    back.stop();
    assert.deepEqual([words(alex, "alex", "report"), words(sam, "alex", "report"), words(sam, "alex", "report2")], [[`Written later by ${alex}`], [`Written later by ${sam}`], ["On its way"]]);
  });
});
