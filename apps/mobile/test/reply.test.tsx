import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { COMMENT_LIMITS, type CommentAnchor, type CommentMessage, type CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import type { Draft } from "@reslope/ui/comments/core/drafts";
import { act, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Platform } from "react-native";
import { DataProvider, type CommentServer, type Data } from "../src/data.ts";
import { sampleComments } from "../src/samples/comments.ts";
import { sampleData, team } from "../src/samples/data.ts";
import { Comments } from "../src/screens/comment-list.tsx";
import { oneLine } from "../src/screens/comment-parts.tsx";
import { useComments } from "../src/screens/comments.ts";
import { press } from "./press.ts";

const settle = (ms = 10) => act(() => new Promise(done => setTimeout(done, ms)));
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button, [role=button]")].find(each => [each.textContent, each.getAttribute("aria-label")].includes(name));
const row = (name: string) => [...document.querySelectorAll("[role=dialog] [role=button][aria-label*=', ']")].find(each => each.getAttribute("aria-label")!.startsWith(name));
const sheet = () => document.querySelector("[role=dialog]")?.textContent ?? "";
const field = () => document.querySelector("textarea") as unknown as HTMLTextAreaElement | null;
const canSend = () => button("Send")!.getAttribute("aria-disabled") !== "true";
const offered = () => [...document.querySelectorAll("[role=button][aria-label^='Mention ']")].map(each => each.textContent!.slice(1));
/** The person puts the caret somewhere. A phone says so too after every letter. */
const point = (at: number) => act(async () => { field()!.focus(); field()!.setSelectionRange(at, at); field()!.dispatchEvent(new window.Event("keyup", { bubbles: true })); });
async function type(text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!.call(field(), text);
    field()!.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}
const refusal = (status: number) => Object.assign(new Error("Refused"), { status });

let root: Root, picks: number, focused: boolean, visits: string[], visited: "missing" | "unreachable" | undefined, show: (open: boolean) => void, refresh: () => void, comments: ReturnType<typeof useComments>;
let onNewest: (() => Promise<undefined>) | undefined;
function Page({ version = "v4" }: { version?: string }) {
  const own = useComments(team, "q3-revenue-review", version), [open, setOpen] = useState(true);
  useEffect(() => { comments = own; show = setOpen; refresh = () => void own.now().open!.refresh(); }, [own]);
  return <Comments library={team} comments={own} open={open} onClose={() => setOpen(false)} writes={focused} onVisit={async ({ scope }) => { visits.push(scope.versionId); return visited && { reason: visited }; }} onNewest={onNewest} onPick={version === "none" ? undefined : () => { picks++; }} />;
}
async function open(server: CommentServer, version?: string) {
  await act(async () => root.render(<DataProvider value={{ ...sampleData, commentServer: () => server } as unknown as Data}><Page version={version} /></DataProvider>));
  await settle();
}
const leave = () => act(async () => root.render(null));
/** A server whose answer to a reply the test gives, and what it was sent: the id and the text. */
function answering(send: (sample: CommentServer, ...given: Parameters<CommentServer["send"]>) => ReturnType<CommentServer["send"]>, change: Partial<CommentServer> = {}) {
  const sample = sampleComments(), sent: { kind: string; id: string; body: string }[] = [];
  return { sample, sent, server: { ...sample, ...change, send(...given) { sent.push({ kind: given[0].kind, id: given[2], body: given[1].body }); return send(sample, ...given); } } as CommentServer };
}

beforeEach(() => { onNewest = undefined; [picks, focused, visits, visited] = [0, false, [], undefined]; root = createRoot(document.body.appendChild(document.createElement("main"))); });
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("shows a text that is only a picture: as a draft, and in its field where the person may not write any more", async () => {
  const base: Pick<Draft, "scope" | "body" | "requestId" | "attachments"> = { scope: { siteId: "report", versionId: "v4", entry: { kind: "main" } }, body: "", requestId: null, attachments: [{ id: "a", name: "photo.png", mimeType: "image/png", byteSize: 3, width: 4, height: 5 }] };
  const drafts: Draft[] = [{ ...base, kind: "reply", threadId: "split", updatedAt: Date.now() }, { ...base, kind: "create", anchor: { kind: "document", schemaVersion: 1, filePath: "index.html" }, updatedAt: Date.now() }], sample = sampleComments();
  await open({ ...sample, drafts: () => ({ read: () => drafts, write() {} }), access: async scope => ({ ...await sample.access(scope), canCreate: false }) });
  assert.match(sheet(), /Draft · Picture/);
  assert.ok(field() && button("Remove picture"));
});

describe("a reply", () => {
  it("goes out with the button, appears at the end of the thread and leaves the field empty for the next one", async () => {
    const { server, sent } = answering((sample, ...given) => sample.send(...given));
    await open(server);
    await press(() => row("Priya Nair"));
    assert.equal(canSend(), false);
    await type("  ");
    assert.equal(canSend(), false);
    await type("One\nTwo ");
    assert.deepEqual([field()!.value, canSend()], ["One\nTwo ", true]);
    await press(() => button("Send"));
    assert.deepEqual(sent.map(({ kind, body }) => [kind, body]), [["reply", "One\nTwo"]]);
    assert.match(sheet(), /enough\..*\(you\)Just nowOne\nTwo/);
    assert.deepEqual([field()!.value, canSend()], ["", false]);
    await type("Three");
    await press(() => button("Send"));
    assert.notEqual(sent[1]!.id, sent[0]!.id);
    await press(() => button("Back to comments"));
    assert.ok(row("Priya Nair")!.getAttribute("aria-label")!.endsWith("4 replies"));
  });

  it("can be as long as the server takes, and comes back whole", async () => {
    await open(sampleComments());
    await press(() => row("Priya Nair"));
    assert.equal(field()!.maxLength, COMMENT_LIMITS.body);
    await type("x".repeat(COMMENT_LIMITS.body));
    await press(() => button("Back to comments"));
    await press(() => row("Priya Nair"));
    assert.equal(field()!.value.length, COMMENT_LIMITS.body);
  });

  it("can be written only by who may answer, in an open thread", async () => {
    const sample = sampleComments();
    let canReply = false;
    const server: CommentServer = { ...sample, async list(request) { const page = await sample.list(request); return { ...page, items: page.items.map(each => ({ ...each, permissions: { ...each.permissions, canReply } })) }; } };
    await open(server);
    await press(() => row("Priya Nair"));
    assert.equal(field(), null);
    canReply = true;
    await act(async () => refresh());
    await settle();
    await type("Half");
    canReply = false;
    await act(async () => refresh());
    await settle();
    assert.match(sheet(), /You can’t reply here any more\./);
    assert.deepEqual([field()!.value, canSend()], ["Half", false]);
  });

  it("stays with its thread, also over closing, resolving and leaving the artifact", async () => {
    const server = sampleComments();
    await open(server);
    await press(() => row("Priya Nair"));
    await type("Half");
    await press(() => button("Back to comments"));
    assert.deepEqual(server.drafts("alex", "report").read().map(({ body }) => body), ["Half"]);
    await press(() => row("Jonas Weber"));
    assert.equal(field()!.value, "");
    await type("Other");
    await act(async () => show(false));
    await act(async () => show(true));
    await settle();
    await press(() => row("Priya Nair"));
    assert.equal(field()!.value, "Half");
    await press(() => button("Resolve"));
    await press(() => button("Show resolved (3)"));
    await press(() => row("Priya Nair, 2 hours"));
    assert.equal(field()!.value, "Half");
    await press(() => button("Reopen"));
    assert.equal(field()!.value, "Half");
    await leave();
    await open(server);
    await press(() => row("Jonas Weber"));
    assert.equal(field()!.value, "Other");
  });

  it("stays in the field if it does not go out, with the reason, and goes out under the same id if it may be there already", async () => {
    for (const [no, words, again] of [[new Error("No route"), "Not sent. No answer from the server.", true], [refusal(502), "Not sent. The server had a problem.", true], [refusal(409), "Not sent. Try again.", false], [refusal(429), "Not sent. Try again.", false]] as const) {
      let fails = true;
      const { server, sent } = answering((sample, ...given) => fails ? Promise.reject(no) : sample.send(...given));
      await open(server);
      await press(() => row("Priya Nair"));
      await type("Yes");
      await press(() => button("Send"));
      assert.ok(sheet().includes(words), sheet());
      assert.doesNotMatch(sheet(), /didn’t load/);
      assert.equal(field()!.value, "Yes");
      await type("Yes!");
      assert.doesNotMatch(sheet(), /Not sent/);
      await type("Yes");
      fails = false;
      await press(() => button("Send"));
      assert.equal(sent[0]!.id === sent[1]!.id, again);
      assert.doesNotMatch(sheet(), /Not sent/);
      assert.equal(field()!.value, "");
      await leave();
    }
  });

  it("becomes a new wording of the one that the server has, if the answer was lost and the text changed since", async () => {
    let lost = 2;
    const { server, sent, sample } = answering(async (sample, target, text, id) => {
      // The server knows the id, so the second try brings nothing new.
      if (target.kind === "reply" && lost < 2) { lost = 0; const { messages } = await sample.thread("split"); return messages.items.at(-1)!; }
      const message = await sample.send(target, text, id);
      if (lost-- > 0) throw new Error("No answer");
      return message;
    });
    await open(server);
    await press(() => row("Priya Nair"));
    await type("Yes");
    await press(() => button("Send"));
    await type("Yes, on Friday");
    await press(() => button("Send"));
    assert.deepEqual(sent.map(({ kind, body }) => `${kind} ${body}`), ["reply Yes", "reply Yes", "edit Yes, on Friday"]);
    const { messages } = await sample.thread("split");
    assert.deepEqual(messages.items.slice(3).map(({ content }) => content.state === "visible" && content.body), ["Yes, on Friday"]);
    assert.equal(field()!.value, "");
  });

  it("goes on as that new wording after the artifact was left before it went out", async () => {
    let step = 0;
    const { server, sent } = answering(async (sample, target, text, id) => {
      step++;
      if (step === 2) return (await sample.thread("split")).messages.items.at(-1)!;
      if (step === 3) throw new Error("No route");
      const message = await sample.send(target, text, id);
      if (step === 1) throw new Error("No answer");
      return message;
    });
    await open(server);
    await press(() => row("Priya Nair"));
    await type("Yes");
    await press(() => button("Send"));
    await type("Yes, on Friday");
    await press(() => button("Send"));
    await leave();
    await open(server);
    await press(() => row("Jonas Weber"));
    await type("Other");
    await press(() => button("Back to comments"));
    assert.deepEqual(server.drafts("alex", "report").read().map(({ kind, body }) => `${kind} ${body}`), ["edit Yes, on Friday", "reply Other"]);
    await press(() => row("Priya Nair"));
    assert.deepEqual([field()!.value, field()!.getAttribute("aria-label")], ["Yes, on Friday", "Edit comment"]);
    await press(() => button("Save"));
    assert.deepEqual(sent.map(({ kind }) => kind), ["reply", "reply", "edit", "edit"]);
    assert.match(sheet(), /\(you\)Just now.*Yes, on Friday/);
  });

  it("asks which wording stays if the one on the server was changed meanwhile", async () => {
    for (const mine of [true, false]) {
      let step = 0;
      const { server, sample } = answering(async (sample, target, text, id) => {
        step++;
        if (step === 1) { await sample.send(target, text, id); throw new Error("No answer"); }
        const { messages } = await sample.thread("split"), last = messages.items.at(-1)!;
        if (step === 2) { Object.assign(last, { revision: 2, content: { state: "visible", body: "Changed elsewhere" } }); return { ...last, revision: 1 }; }
        if (step === 3) throw refusal(409);
        return sample.send(target, text, id);
      });
      await open(server);
      await press(() => row("Priya Nair"));
      await type("Yes");
      await press(() => button("Send"));
      await type("Yes, on Friday");
      await press(() => button("Send"));
      assert.match(sheet(), /Latest saved comment:.*Changed elsewhere/);
      assert.equal(button("Save")!.getAttribute("aria-disabled"), "true");
      await press(() => button(mine ? "Save mine" : "Keep the other"));
      assert.doesNotMatch(sheet(), /Latest saved|Could not/);
      assert.equal(field()!.value, "");
      const { content } = (await sample.thread("split")).messages.items.at(-1)!;
      assert.equal(content.state === "visible" && content.body, mine ? "Yes, on Friday" : "Changed elsewhere");
      await leave();
    }
  });

  it("can still be copied where the person may not answer any more, and in a thread that is gone", async () => {
    for (const [status, words] of [[403, "You can’t reply here any more."], [404, "This thread is gone."]] as const) {
      let gone = false;
      const sample = sampleComments(), { server } = answering(async (_, { thread }) => { gone = status === 404; thread.permissions.canReply = false; throw refusal(status); }, {
        thread: async id => { if (gone) throw refusal(404); return sample.thread(id); },
        async list(request) { const page = await sample.list(request); return { ...page, items: page.items.filter(({ thread }) => !gone || thread.id !== "split") }; },
      });
      await open(server);
      await press(() => row("Priya Nair"));
      await type("Yes");
      await press(() => button("Send"));
      assert.ok(sheet().includes(words), sheet());
      assert.deepEqual([field()!.value, canSend()], ["Yes", false]);
      assert.match(sheet(), /Can we split expansion/);
      assert.equal(button("Resolve") === undefined, gone);
      await press(() => button("Back to comments"));
      assert.deepEqual([field()!.getAttribute("aria-label"), field()!.value], ["Add a comment", ""]);
      assert.equal(row("Priya Nair") === undefined, gone);
      await leave();
    }
  });

  it("goes with all comments if nobody is signed in any more, and is there again after that", async () => {
    let status = 401;
    const { server } = answering(async () => { throw refusal(status); });
    await open(server);
    await press(() => row("Priya Nair"));
    await type("Yes");
    await press(() => button("Send"));
    assert.match(sheet(), /You can’t read these comments/);
    assert.equal(field(), null);
    await leave();
    status = 500;
    await open(server);
    await press(() => row("Priya Nair"));
    assert.equal(field()!.value, "Yes");
  });

  it("touches nothing but itself when the answer comes late", async () => {
    for (const fails of [false, true]) {
      const { promise, resolve } = Promise.withResolvers<void>();
      const { server, sent } = answering(async (sample, ...given) => { await promise; if (fails) throw new Error("No route"); return sample.send(...given); });
      await open(server);
      await press(() => row("Priya Nair"));
      await type("Yes");
      await press(() => button("Send"));
      // Twice as quickly as a person can.
      await act(async () => button("Send")!.click());
      await type("Yes and more");
      assert.equal(field()!.value, "Yes");
      await press(() => button("Back to comments"));
      await press(() => row("Jonas Weber"));
      await type("Oth");
      assert.equal(canSend(), false, "one at a time");
      resolve();
      await settle();
      assert.equal(sent.length, 1);
      assert.equal(sheet().includes("Your reply was not sent. It is still in its thread."), fails);
      assert.doesNotMatch(sheet(), /No answer from/);
      assert.equal(field()!.value, "Oth");
      await type("Other");
      assert.equal(canSend(), true);
      await press(() => button("Back to comments"));
      await press(() => row("Priya Nair"));
      assert.equal(field()!.value, fails ? "Yes" : "");
      assert.equal(sheet().includes("Not sent. No answer from the server."), fails);
      await leave();
    }
  });

  it("does not stay in the field if an iPhone corrects its last word with the tap that sends it", async () => {
    const { server, sample, sent } = answering((all, ...given) => all.send(...given));
    await open(server);
    await press(() => row("Priya Nair"));
    await type("Her wrok");
    await act(async () => {
      button("Send")!.click();
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!.call(field(), "Her work");
      field()!.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    await settle();
    assert.deepEqual([sent.map(({ body }) => body), field()!.value, sample.drafts("alex", "report").read()], [["Her wrok"], "", []]);
  });

  it("is not sent twice if the artifact was left before the answer, which takes nothing else away", async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    const { server, sent } = answering(async (sample, ...given) => { await promise; return sample.send(...given); });
    await open(server);
    await press(() => row("Priya Nair"));
    await type("Yes");
    await press(() => button("Send"));
    await leave();
    await open(server);
    await press(() => row("Jonas Weber"));
    await type("Later");
    await leave();
    resolve();
    await settle();
    await open(server);
    await press(() => row("Jonas Weber"));
    assert.equal(field()!.value, "Later");
    await press(() => button("Back to comments"));
    await press(() => row("Priya Nair"));
    assert.deepEqual([field()!.value, sent.length], ["", 1]);
    assert.match(sheet(), /\(you\)Just nowYes/);
  });

  it("does not come back if its answer came while the artifact was open again, and the next one is another reply", async () => {
    const { promise, resolve } = Promise.withResolvers<void>(), { server, sample, sent } = answering(async (all, ...given) => { await promise; return all.send(...given); });
    await open(server);
    await press(() => row("Priya Nair"));
    await type("One");
    await press(() => button("Send"));
    await leave();
    await open(server);
    resolve();
    await settle();
    await press(() => row("Priya Nair"));
    assert.equal(field()!.value, "");
    await type("Two");
    await press(() => button("Send"));
    assert.deepEqual(sent.map(({ kind, body }) => `${kind} ${body}`), ["reply One", "reply Two"]);
    await leave();
    assert.deepEqual(sample.drafts("alex", "report").read(), []);
  });

  it("leaves the field of a later visit as soon as the server has it, and stays there after a no or without an answer", async () => {
    for (const cause of [undefined, refusal(429), new Error("No route")]) {
      const { promise, resolve } = Promise.withResolvers<void>(), { server, sent } = answering(async (all, ...given) => { await promise; if (cause && sent.length === 1) throw cause; return all.send(...given); });
      await open(server);
      await press(() => row("Priya Nair"));
      await type("Yes");
      await press(() => button("Send"));
      await leave();
      await open(server);
      await press(() => row("Priya Nair"));
      assert.equal(field()!.value, "Yes");
      resolve();
      await settle();
      assert.deepEqual([field()!.value, canSend()], cause ? ["Yes", true] : ["", false]);
      if (!cause) await type("Two");
      await press(() => button("Send"));
      assert.deepEqual([sent.map(({ body }) => body), sent[0]!.id === sent[1]!.id, field()!.value], [["Yes", cause ? "Yes" : "Two"], cause instanceof Error && !("status" in cause), ""]);
      await leave();
    }
  });

  it("goes out as a later visit has changed it if the server said no to the first wording", async () => {
    const { promise, resolve } = Promise.withResolvers<void>(), { server, sample, sent } = answering(async (all, ...given) => { await promise; if (sent.length === 1) throw refusal(429); return all.send(...given); });
    await open(server);
    await press(() => row("Priya Nair"));
    await type("Yes");
    await press(() => button("Send"));
    await leave();
    await open(server);
    await press(() => row("Priya Nair"));
    await type("Yes, on Friday");
    resolve();
    await settle();
    assert.equal(field()!.value, "Yes, on Friday");
    await press(() => button("Send"));
    assert.deepEqual([sent.map(({ kind, body }) => `${kind} ${body}`), field()!.value], [["reply Yes", "reply Yes, on Friday"], ""]);
    await leave();
    assert.deepEqual(sample.drafts("alex", "report").read(), []);
  });

  it("is a new wording of the one that the server has if a later visit has changed it", async () => {
    const { promise, resolve } = Promise.withResolvers<void>(), { server, sample, sent } = answering(async (all, ...given) => {
      await promise;
      // It has the first one already.
      return sent.length === 2 ? (await all.thread("split")).messages.items.at(-1)! : all.send(...given);
    });
    await open(server);
    await press(() => row("Priya Nair"));
    await type("Yes");
    await press(() => button("Send"));
    await leave();
    await open(server);
    await press(() => row("Priya Nair"));
    await type("Yes, on Friday");
    resolve();
    await settle();
    assert.equal(field()!.value, "Yes, on Friday");
    await press(() => button("Send"));
    assert.deepEqual([sent.map(({ kind, body }) => `${kind} ${body}`), sent[0]!.id === sent[1]!.id, field()!.value], [["reply Yes", "reply Yes", "edit Yes, on Friday"], true, ""]);
    await leave();
    assert.deepEqual(sample.drafts("alex", "report").read(), []);
  });

  it("is not there again after a second visit that only looked at it, while it was on its way", async () => {
    const { promise, resolve } = Promise.withResolvers<void>(), { server, sample } = answering(async (all, ...given) => { await promise; return all.send(...given); });
    await open(server);
    await press(() => row("Priya Nair"));
    await type("Yes");
    await press(() => button("Send"));
    await leave();
    await open(server);
    await press(() => row("Priya Nair"));
    await press(() => button("Back to comments"));
    resolve();
    await settle();
    await leave();
    assert.deepEqual(sample.drafts("alex", "report").read(), []);
  });

  it("is a reply of its own after a new wording of the last one was given up", async () => {
    let step = 0;
    const { server, sent, sample } = answering(async (all, target, text, id) => {
      step++;
      if (step === 2) return (await all.thread("split")).messages.items.at(-1)!;
      if (step === 3) throw new Error("No route");
      const message = await all.send(target, text, id);
      if (step === 1) throw new Error("No answer");
      return message;
    });
    await open(server);
    await press(() => row("Priya Nair"));
    await type("First");
    await press(() => button("Send"));
    await type("First, on Friday");
    await press(() => button("Send"));
    // It says that it changes the first one. The cross leaves that.
    assert.equal(field()!.getAttribute("aria-label"), "Edit comment");
    await press(() => button("Cancel"));
    assert.doesNotMatch(sheet(), /Not sent|Could not|No answer/);
    await type("Second");
    await press(() => button("Send"));
    assert.deepEqual(sent.map(({ kind, body }) => `${kind} ${body}`), ["reply First", "reply First", "edit First, on Friday", "reply Second"]);
    assert.deepEqual((await sample.thread("split")).messages.items.slice(3).map(({ content }) => content.state === "visible" && content.body), ["First", "Second"]);
  });

  it("belongs to the thread that is open, also if two were tapped in the same moment", async () => {
    await open(sampleComments());
    await press(() => row("Priya Nair"));
    await type("First");
    await press(() => button("Back to comments"));
    await press(() => button("Show resolved (2)"));
    const [first, second] = [row("Priya Nair"), row("Lena Fischer")] as HTMLElement[];
    await act(async () => { first!.click(); second!.click(); });
    await settle();
    await press(() => button("Reopen"));
    await type("Second");
    assert.equal(field()!.value, "Second");
    await press(() => button("Back to comments"));
    await press(() => row("Priya Nair"));
    assert.equal(field()!.value, "First");
  });

  it("can be copied or sent again after a no, once the server says what the person may do", async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    let may = true;
    const { server, sample } = answering(async (all, ...given) => { if (may) return all.send(...given); await promise; throw refusal(403); });
    const allow = async (on: boolean) => { may = on; (await sample.thread("split")).permissions = { ...(await sample.thread("split")).permissions, canReply: on }; };
    const visit = () => open({ ...server, list: async (...asked) => structuredClone(await sample.list(...asked)) });
    await visit();
    await press(() => row("Priya Nair"));
    await type("Yes");
    may = false;
    await press(() => button("Send"));
    await press(() => button("Back to comments"));
    await allow(false);
    resolve();
    await settle();
    for (const again of [false, true]) {
      if (again) { await leave(); await visit(); }
      await press(() => row("Priya Nair"));
      assert.match(sheet(), /You can’t reply here any more\./);
      assert.deepEqual([field()!.value, canSend()], ["Yes", false]);
    }
    await press(() => button("Back to comments"));
    await allow(true);
    await act(async () => refresh());
    await settle();
    await press(() => row("Priya Nair"));
    assert.deepEqual([field()!.value, canSend()], ["Yes", true]);
    assert.doesNotMatch(sheet(), /any more/);
  });

  it("goes with all comments if nobody is signed in any more when the other wording is looked up", async () => {
    let lost = true;
    const { server, sample } = answering(async (all, target, ...given) => {
      if (target.kind === "edit") throw refusal(409);
      if (!lost) return (await all.thread("split")).messages.items.at(-1)!;
      lost = false;
      await all.send(target, ...given);
      throw new Error("No answer");
    }, { thread: async () => { throw refusal(401); } });
    await open(server);
    await press(() => row("Priya Nair"));
    await type("Yes");
    await press(() => button("Send"));
    await type("Yes, on Friday");
    await press(() => button("Send"));
    assert.match(sheet(), /You can’t read these comments/);
    assert.deepEqual(sample.drafts("alex", "report").read().map(({ body }) => body), ["Yes, on Friday"]);
  });

  it("says that it was sent if the comments do not load after it", async () => {
    let offline = false;
    const { server, sample } = answering(async (all, ...given) => { const message = await all.send(...given); offline = true; return message; });
    await open({ ...server, async list(...asked) { if (offline) throw new Error("No route"); return structuredClone(await sample.list(...asked)); } });
    await press(() => row("Priya Nair"));
    await type("Yes");
    await press(() => button("Send"));
    assert.equal(field()!.value, "");
    assert.match(sheet(), /Your reply was sent\. It appears when the comments load again\./);
  });

  it("is there with its new wording in a long thread, before the rest of it was loaded", async () => {
    const sample = sampleComments("long");
    let lost = true;
    const server: CommentServer = { ...sample, async send(target) {
      if (lost || target.kind === "edit") { lost = false; throw new Error("No answer"); }
      return { ...target.thread.messages.items[1]!, id: "new" };
    } };
    await open(server);
    await press(() => row("Maximiliane"));
    await type("Yes");
    await press(() => button("Send"));
    await type("Yes, on Friday");
    await press(() => button("Send"));
    await leave();
    await open(server);
    await press(() => row("Maximiliane"));
    assert.ok(button("Load more replies"));
    assert.equal(field()!.value, "Yes, on Friday");
    const [kept] = sample.drafts("alex", "report").read();
    assert.deepEqual([kept!.kind, kept!.messageId], ["edit", "new"]);
  });

  it("is shown in a long thread too, after the rest of it", async () => {
    const sample = sampleComments("long"), later: CommentMessage[] = [];
    await open({ ...sample,
      async send(target, { body }) { const [message] = [{ ...target.thread.messages.items[1]!, id: "new", content: { state: "visible", body } as const }]; later.push(message); return message; },
      async replies(id, cursor) { const page = await sample.replies(id, cursor); return { ...page, items: [...page.items, ...later] }; } });
    await press(() => row("Maximiliane"));
    await type("Thanks");
    await press(() => button("Send"));
    assert.equal(button("Load more replies"), undefined);
    assert.match(sheet(), /The first one\..*Thanks[^a-z]*(More emoji)?[^a-z]*$/);
  });

  it("does not move the thread under a picture, also not once that is closed", async () => {
    const sample = sampleComments("long"), { promise, resolve } = Promise.withResolvers<void>();
    await open({ ...sample, list: async asked => structuredClone(await sample.list(asked)), async send(...given) { await promise; return sample.send(...given); } });
    await press(() => row("Mei Tanaka"));
    await settle(850);
    const picture = document.querySelector("[role=dialog] [aria-label='Picture, chart.png']")!, above: Element[] = [];
    for (let each = picture.parentElement; each; each = each.parentElement) {
      above.push(each);
      Object.defineProperty(each, "scrollHeight", { value: 2000 });
      each.scrollTop = 60;
    }
    await type("Thanks");
    await press(() => button("Send"));
    await press(() => picture);
    await act(async () => resolve());
    await settle();
    assert.match(sheet(), /Thanks/);
    await press(() => document.querySelector("[aria-modal=true] [aria-label=Close]"));
    assert.ok(above.every(each => each.scrollTop === 60));
  });

  it("says so if the phone has no space for it", async () => {
    const sample = sampleComments();
    await open({ ...sample, drafts: () => ({ read: () => [], write() { throw new Error("No space"); } }) });
    await press(() => row("Priya Nair"));
    await type("Yes");
    await settle(300);
    assert.match(sheet(), /Your phone has no space left\./);
    await press(() => button("Send"));
    assert.match(sheet(), /\(you\)Just nowYes/);
    assert.doesNotMatch(sheet(), /no space/);
  });
});

describe("somebody named in a reply", () => {
  /** A server that says for which words it was asked, and what it was sent. */
  function naming(people?: CommentServer["people"]) {
    const sample = sampleComments(), asked: string[] = [], sent: Parameters<CommentServer["send"]>[1][] = [];
    return { asked, sent, server: { ...sample, people(scope, word) { asked.push(word); return (people ?? sample.people)(scope, word); }, send(...given) { sent.push(given[1]); return sample.send(...given); } } as CommentServer };
  }

  it("is found by a part of the name once the person stops typing, and goes along with the reply", async () => {
    const { server, asked, sent } = naming();
    await open(server);
    await press(() => row("Priya Nair"));
    await type("Ask @J");
    await settle(100);
    await type("Ask @Jo");
    assert.deepEqual([asked, offered()], [[], []]);
    await settle(200);
    assert.deepEqual([asked, offered()], [["Jo"], ["Jonas Weber", "Johanna Lind"]]);
    await type("Ask @Joh");
    assert.deepEqual([asked, offered()], [["Jo"], ["Johanna Lind"]]);
    await press(() => button("Mention Johanna Lind"));
    assert.deepEqual([field()!.value, field()!.selectionStart, offered()], ["Ask @Johanna Lind ", 18, []]);
    await settle(200);
    assert.deepEqual(asked, ["Jo"]);
    await press(() => button("Send"));
    assert.equal(sent[0]!.body, "Ask @Johanna Lind");
    assert.deepEqual(sent[0]!.mentions.map(({ label, start, end }) => [label, start, end]), [["Johanna Lind", 4, 17]]);
  });

  it("can stand in the middle, where the caret is, and leaves it right after the name", async () => {
    await open(naming().server);
    await press(() => row("Priya Nair"));
    await type("Hi @me, thanks");
    await point(6);
    await settle(200);
    await press(() => button("Mention Mei Tanaka"));
    assert.deepEqual([field()!.value, field()!.selectionStart], ["Hi @Mei Tanaka , thanks", 15]);
  });

  // Twenty names with a pause after each take 4 seconds alone, and more on a slow computer.
  it("is not looked for in an address, while the reply is on its way or once there are twenty", { timeout: 20_000 }, async () => {
    const { server, asked } = naming(), never = new Promise<never>(() => {});
    await open({ ...server, send: () => never });
    await press(() => row("Priya Nair"));
    await type("mei@tanaka");
    await settle(200);
    assert.deepEqual(asked, []);
    for (let count = 0; count < 20; count++) {
      await type(field()!.value.replace("mei@tanaka", "") + "@Mei");
      await point(field()!.value.length);
      // After the first time they are offered at once.
      if (!count) await settle(190);
      await press(() => button("Mention Mei Tanaka"));
    }
    asked.length = 0;
    await type(field()!.value + "@Mei");
    await point(field()!.value.length);
    await settle(200);
    assert.deepEqual([asked, offered()], [[], []]);
    await type("@Mei");
    await press(() => button("Send"));
    await settle(200);
    assert.deepEqual([asked, offered()], [[], []]);
  });

  it("is not offered after a late answer for another word, nor without an answer", async () => {
    const answers: Record<string, PromiseWithResolvers<{ userId: string; label: string }[]>> = {};
    await open(naming((_scope, word) => (answers[word] = Promise.withResolvers()).promise).server);
    await press(() => row("Priya Nair"));
    await type("@a");
    await settle(200);
    await type("@b");
    await settle(200);
    await act(async () => answers.a!.resolve([{ userId: "abe", label: "Abe" }]));
    assert.deepEqual(offered(), []);
    await act(async () => answers.b!.reject(new Error("No route")));
    assert.deepEqual([offered(), /Not sent/.test(sheet())], [[], false]);
    await type("@bo");
    await settle(200);
    await act(async () => answers.bo!.resolve([{ userId: "bo", label: "Bo" }, { userId: "bob", label: "Bob" }]));
    await type("@bob");
    await settle(200);
    assert.deepEqual(offered(), ["Bob"]);
    await act(async () => answers.bob!.reject(new Error("No route")));
    assert.deepEqual(offered(), []);
    await type("@b2");
    await settle(200);
    await act(async () => answers.b2!.resolve([{ userId: "bo", label: "Bo" }]));
    assert.deepEqual(offered(), ["Bo"]);
  });

  it("is not asked for by somebody who is signed out: all comments go", async () => {
    await open(naming(async () => { throw refusal(401); }).server);
    await press(() => row("Priya Nair"));
    await type("@J");
    await settle(200);
    assert.match(sheet(), /You can’t read these comments/);
  });

  it("has to be chosen again under another name, and the reply says so", async () => {
    const { server, sent } = answering((sample, ...given) => given[1].mentions.length ? Promise.reject(refusal(400)) : sample.send(...given));
    await open(server);
    await press(() => row("Priya Nair"));
    await type("@Jo");
    await settle(200);
    await press(() => button("Mention Jonas Weber"));
    await press(() => button("Send"));
    assert.match(sheet(), /Not sent\. Somebody you named has another name now or can’t be named here\./);
    await type("Jonas?");
    await press(() => button("Send"));
    assert.deepEqual([sent.length, sent[0]!.id === sent[1]!.id, field()!.value], [2, false, ""]);
  });
});

describe("a new comment", () => {
  type Create = CommentServer["create"];
  /** A server whose answer to a new comment the test gives, and what it was sent. */
  function creating(create: (sample: CommentServer, ...given: Parameters<Create>) => ReturnType<Create> = (sample, ...given) => sample.create(...given), change: Partial<CommentServer> = {}) {
    const sample = sampleComments(), sent: { version: string; id: string; body: string; anchor: Parameters<Create>[0]["anchor"] }[] = [];
    const server: CommentServer = { ...sample, ...change, create(...given) { sent.push({ version: given[0].scope.versionId, id: given[2], body: given[1].body, anchor: given[0].anchor }); return create(sample, ...given); } };
    return { sample, sent, server };
  }
  const label = () => field()?.getAttribute("aria-label"), drafts = (server: CommentServer) => server.drafts("alex", "report").read().map(({ kind, body }) => `${kind} ${body}`);
  const rights = async (change: object) => ({ ...await sampleComments().access({ siteId: "report", versionId: "v4", entry: { kind: "main" } }), ...change });

  it("is written below the list, is about the whole artifact and comes first in the list", async () => {
    let target: Parameters<Create>[0] | undefined;
    const { server, sent } = creating((sample, ...given) => { target = given[0]; return sample.create(...given); });
    await open(server);
    assert.deepEqual([label(), canSend()], ["Add a comment", false]);
    await type("Ship it ");
    await press(() => button("Send"));
    assert.deepEqual(target, { kind: "create", scope: { siteId: "report", versionId: "v4", entry: { kind: "main" } }, anchor: { kind: "document", schemaVersion: 1, filePath: "index.html" } });
    assert.deepEqual([sent.map(({ body }) => body), field()!.value, drafts(server)], [["Ship it"], "", []]);
    assert.match(sheet(), /Comments5AAlex Morgan\(you\)Just nowShip itSSam Okafor/);
    await type("Another");
    await press(() => button("Send"));
    assert.notEqual(sent[1]!.id, sent[0]!.id);
  });

  it("is brought into sight where the list has it, which a reply and one that was not sent are not", async () => {
    // Every row says that it is here.
    viewSize = { ...viewSize, y: 70 };
    let fails = true;
    await open(creating(async (sample, ...given) => { if (fails) throw refusal(500); return sample.create(...given); }).server);
    const above: Element[] = [], top = () => above.some(each => each.scrollTop === 70);
    for (let each = row("Jonas Weber")?.parentElement; each; each = each.parentElement) above.push(each);
    for (const each of above) each.scrollTop = 300;
    await type("Ship it");
    await press(() => button("Send"));
    assert.equal(top(), false);
    await press(() => row("Priya Nair"));
    await type("Yes");
    await press(() => button("Send"));
    await press(() => button("Back to comments"));
    assert.equal(top(), false);
    fails = false;
    await press(() => button("Send"));
    assert.equal(top(), true);
    viewSize = { ...viewSize, y: 0 };
  });

  it("is brought into sight once, and not again when more of the list loads", async () => {
    const sample = sampleComments();
    await open({ ...sample, async list(asked, cursor) {
      const { items, ...page } = await sample.list(asked), start = Number(cursor ?? 0);
      return { ...page, items: structuredClone(items.slice(start, start + 3)), nextCursor: items.length > start + 3 ? String(start + 3) : null };
    } });
    await type("Ship it");
    await press(() => button("Send"));
    await act(async () => show(false));
    for (const id of ["1", "2", "3"]) await sample.create({ kind: "create", scope: { siteId: "report", versionId: "v4", entry: { kind: "main" } }, anchor: { kind: "document", schemaVersion: 1, filePath: "index.html" } }, { body: `Later ${id}`, format: "lightweight", mentions: [], images: [] }, id);
    await act(async () => show(true));
    await settle();
    const more = button("Load more comments")!, above: Element[] = [];
    for (let each = more.parentElement; each; each = each.parentElement) above.push(each);
    for (const each of above) each.scrollTop = 800;
    assert.doesNotMatch(sheet(), /Ship it/);
    await press(() => more);
    assert.match(sheet(), /Ship it/);
    assert.ok(above.every(each => each.scrollTop === 800));
  });

  it("is kept apart from every reply, also after the artifact was left", async () => {
    const { server } = creating();
    await open(server);
    await type("About all");
    await press(() => row("Priya Nair"));
    assert.deepEqual([label(), field()!.value], ["Reply", ""]);
    await type("About one");
    await press(() => button("Back to comments"));
    assert.deepEqual([label(), field()!.value], ["Add a comment", "About all"]);
    await leave();
    assert.deepEqual(drafts(server).sort(), ["create About all", "reply About one"]);
    await open(server);
    assert.equal(field()!.value, "About all");
    await press(() => row("Priya Nair"));
    assert.equal(field()!.value, "About one");
  });

  it("is there only for who may write one, and can still be copied after that was taken away", async () => {
    let canCreate = false;
    await open(creating(undefined, { access: () => rights({ canCreate }) }).server);
    assert.deepEqual([field(), Boolean(row("Priya Nair"))], [null, true]);
    assert.match(sheet(), /You can read these comments, but not write one\./);
    canCreate = true;
    await act(async () => refresh());
    await settle();
    assert.doesNotMatch(sheet(), /but not write one/);
    await type("Half");
    canCreate = false;
    await act(async () => refresh());
    await settle();
    assert.match(sheet(), /You can’t comment here any more\./);
    assert.deepEqual([field()!.value, canSend()], ["Half", false]);
    await leave();
    await open(creating(undefined, { who: async () => ({ siteId: "report", userId: "alex" }) }).server);
    assert.deepEqual([field(), Boolean(row("Priya Nair"))], [null, true], "a server that names no file");
  });

  it("goes to a newer version without its place, which the app says before", async () => {
    let canCreate = true, went = 0;
    onNewest = async () => { went++; return undefined; };
    const { server, sent } = creating(undefined, { access: () => rights({ canCreate }) });
    await open(server);
    await act(async () => { comments.place({ kind: "html", schemaVersion: 1, filePath: "index.html", selector: "h1", quote: { exact: "By product" }, viewport: { width: 390, height: 700 } }); });
    await type("Half");
    canCreate = false;
    await act(async () => refresh());
    await settle();
    assert.match(sheet(), /There’s a newer version\. Your comment goes there, about the whole artifact\./);
    await press(() => button("Open the newer version"));
    await leave();
    canCreate = true;
    await open(server, "v5");
    assert.deepEqual([went, field()!.value, sheet().includes("By product")], [1, "Half", false]);
    await press(() => button("Send"));
    assert.deepEqual([sent.map(({ version, body }) => [version, body]), drafts(server)], [[["v5", "Half"]], []]);
  });

  it("goes out once after a lost answer, and what was changed since is its new wording", async () => {
    for (const changed of [false, true]) {
      let first: Awaited<ReturnType<Create>> | undefined;
      const edits: string[] = [], sample = sampleComments();
      const { server, sent } = creating(async (_, ...given) => {
        if (first) return first;
        first = await sample.create(...given);
        throw new Error("No answer");
      }, { ...sample, send(target, text, id) { edits.push(`${target.kind} ${text.body}`); return sample.send(target, text, id); } });
      await open(server);
      await type("Ship it");
      await press(() => button("Send"));
      assert.match(sheet(), /Not sent\. No answer from the server\./);
      if (changed) await type("Ship it on Friday");
      await press(() => button("Send"));
      assert.equal(sent[0]!.id, sent[1]!.id);
      assert.deepEqual([edits, field()!.value], [changed ? ["edit Ship it on Friday"] : [], ""]);
      assert.equal(sheet().match(/Ship it/g)!.length, 1);
      await leave();
      assert.deepEqual(drafts(server), []);
    }
  });

  it("goes on in the version that is on the screen, unless the server may have it in the other one", async () => {
    for (const [canReadVersions, fails, version] of [[true, false, "v5"], [false, true, "v4"], [true, true, "v4"]] as const) {
      let lost = fails;
      const { server, sent } = creating((sample, ...given) => { if (lost) { lost = false; return Promise.reject(new Error("No answer")); } return sample.create(...given); }, { access: () => rights({ canReadVersions }) });
      await open(server);
      await type("Ship it");
      if (fails) await press(() => button("Send"));
      await leave();
      await open(server, "v5");
      assert.equal(field()!.value, "Ship it");
      await press(() => button("Send"));
      assert.equal(sent.at(-1)!.version, version);
      await leave();
      assert.deepEqual(drafts(server), []);
    }
  });

  it("begins in the version on the screen with the same request if the other one takes no comments and has none", async () => {
    // An older server refuses before it looks. Asked with the same request here, it still tells that it has the comment.
    for (const has of [false, true]) {
      let step = 0;
      const { server, sent } = creating((sample, ...given) => {
        if (!step++) return Promise.reject(new Error("No answer"));
        return given[0].scope.versionId === "v4" ? Promise.reject(refusal(403)) : has ? Promise.reject(refusal(409)) : sample.create(...given);
      }, { access: () => rights({ canReadVersions: false }) });
      await open(server);
      await type("Ship it");
      await press(() => button("Send"));
      await leave();
      await open(server, "v5");
      await press(() => button("Send"));
      assert.deepEqual(sent.map(({ version }) => version), ["v4", "v4", "v5"]);
      assert.equal(new Set(sent.map(({ id }) => id)).size, 1);
      assert.equal(field()!.value, has ? "Ship it" : "");
      assert.equal(/Not sent/.test(sheet()), has);
      await leave();
      assert.deepEqual(server.drafts("alex", "report").read().map(each => each.requestId), has ? [sent[0]!.id] : []);
    }
  });

  it("finds the comment that it began in the version on the screen when that answer was lost too", async () => {
    let step = 0;
    const { server, sent } = creating((sample, ...given) => {
      const answer = [() => Promise.reject(new Error("No answer")), () => Promise.reject(refusal(403)), () => Promise.reject(new Error("No answer")), () => Promise.reject(refusal(409))][step++];
      return answer ? answer() : sample.create(...given);
    }, { access: () => rights({ canReadVersions: false }) });
    await open(server);
    await type("Ship it");
    await press(() => button("Send"));
    await leave();
    await open(server, "v5");
    await press(() => button("Send"));
    assert.equal(field()!.value, "Ship it");
    await press(() => button("Send"));
    assert.deepEqual(sent.map(({ version }) => version), ["v4", "v4", "v5", "v4", "v5"]);
    assert.equal(new Set(sent.map(({ id }) => id)).size, 1);
    assert.equal(field()!.value, "");
    await leave();
    assert.deepEqual(drafts(server), []);
  });

  it("never goes out under a new id while the server may have it in a version between", async () => {
    const saved = new Map<string, string>();
    // As the server does it: it knows an id only with what it came with, and takes a new one only in its latest version.
    let latest = "v4", lost = 0;
    const { server, sent } = creating(async (sample, ...given) => {
      const [{ scope: { versionId } }, , id] = given;
      if (!lost++) throw new Error("No answer");
      if (saved.has(id) && saved.get(id) !== versionId) throw refusal(409);
      if (!saved.has(id) && versionId !== latest) throw refusal(403);
      saved.set(id, versionId);
      if (lost === 3) throw new Error("No answer");
      return sample.create(...given);
    }, { access: () => rights({ canReadVersions: false }) });
    await open(server);
    await type("Ship it");
    await press(() => button("Send"));
    for (latest of ["v5", "v6"]) {
      await leave();
      await open(server, latest);
      await press(() => button("Send"));
      assert.equal(field()!.value, "Ship it");
    }
    await press(() => button("Send"));
    assert.deepEqual([...saved.values()], ["v5"]);
    assert.equal(new Set(sent.map(({ id }) => id)).size, 1);
    assert.match(sheet(), /Not sent/);
    // The person sees it in the list and erases the text. What they write then is another comment.
    await type(" ");
    await type("About v6");
    await press(() => button("Send"));
    assert.deepEqual([...saved.values()], ["v5", "v6"]);
    assert.equal(field()!.value, "");
  });

  it("is about the version on the screen once what the server may have in the other one was erased", async () => {
    let lost = true;
    const { server, sent } = creating((sample, ...given) => { if (lost) { lost = false; return Promise.reject(new Error("No answer")); } return sample.create(...given); });
    await open(server);
    await type("Ship it");
    await press(() => button("Send"));
    await leave();
    await open(server, "v5");
    await type(" ");
    await type("About v5");
    await press(() => button("Send"));
    assert.deepEqual(sent.map(({ version, body }) => `${version} ${body}`), ["v4 Ship it", "v5 About v5"]);
    assert.notEqual(sent[0]!.id, sent[1]!.id);
  });

  it("stays below the list as a new wording of the one that the server has, and is never a reply in its thread", async () => {
    for (const left of [false, true]) {
      let step = 0, first: Awaited<ReturnType<Create>>;
      const sample = sampleComments(), edits: string[] = [];
      const { server } = creating(async (_, ...given) => {
        if (step++) return first;
        first = await sample.create(...given);
        throw new Error("No answer");
      }, { ...sample, async send(target, text, id) {
        edits.push(`${target.kind} ${text.body}`);
        if (edits.length === 1) throw new Error("No route");
        return sample.send(target, text, id);
      } });
      await open(server);
      await type("Ship it");
      await press(() => button("Send"));
      await type("Ship it on Friday");
      await press(() => button("Send"));
      assert.match(sheet(), /Not sent/);
      await type("Ship it on Monday");
      if (left) {
        await leave();
        await open(server);
      }
      await act(async () => refresh());
      await settle();
      await press(() => row("Alex Morgan"));
      assert.deepEqual([label(), field()!.value], ["Reply", ""]);
      await type("One more thing");
      await press(() => button("Send"));
      await press(() => button("Back to comments"));
      assert.deepEqual([label(), field()!.value], ["Add a comment", "Ship it on Monday"]);
      await press(() => button("Send"));
      assert.deepEqual(edits, ["edit Ship it on Friday", "reply One more thing", "edit Ship it on Monday"]);
      assert.deepEqual(first!.messages.items.map(({ content }) => content.state === "visible" && content.body), ["Ship it on Monday", "One more thing"]);
      assert.equal(field()!.value, "");
      await leave();
      assert.deepEqual(drafts(server), []);
    }
  });

  it("keeps its new wording after the first one was in the field again", async () => {
    let first: Awaited<ReturnType<Create>> | undefined;
    const sample = sampleComments(), { server } = creating(async (_, ...given) => {
      if (first) return first;
      first = await sample.create(...given);
      throw new Error("No answer");
    }, { ...sample, async send() { throw new Error("No route"); } });
    await open(server);
    for (const text of ["Friday", "Friday at noon"]) {
      await type(text);
      await press(() => button("Send"));
    }
    // It is written to the phone a moment after each change.
    for (const [text, kept] of [["Friday", []], ["Friday at six", ["create Friday at six"]]] as const) {
      await type(text);
      await settle(270);
      assert.deepEqual(drafts(server), kept);
    }
    await leave();
    await open(server);
    assert.equal(field()!.value, "Friday at six");
  });

  it("is not taken away by the late answer to another one with the same words", async () => {
    let first: Awaited<ReturnType<Create>> | undefined;
    const sample = sampleComments(), { promise, resolve } = Promise.withResolvers<void>(), { server } = creating(async (_, ...given) => {
      if (first) return first;
      first = await sample.create(...given);
      throw new Error("No answer");
    }, { ...sample, async send(...given) { await promise; return sample.send(...given); } });
    await open(server);
    for (const text of ["Friday", "Friday at noon"]) {
      await type(text);
      await press(() => button("Send"));
    }
    await leave();
    await open(server, "v5");
    for (const text of ["", "Friday at noon"]) await type(text);
    await leave();
    await act(async () => resolve());
    await settle();
    assert.deepEqual(drafts(server), ["create Friday at noon"]);
  });

  it("is sent also if the phone has no space for its new wording", async () => {
    let first: Awaited<ReturnType<Create>> | undefined;
    const sample = sampleComments(), { server } = creating(async (_, ...given) => {
      if (first) return first;
      first = await sample.create(...given);
      throw new Error("No answer");
    }, { ...sample, drafts: () => ({ read: () => [], write() { throw new Error("No space left"); } }) });
    await open(server);
    for (const text of ["Friday", "Friday at noon"]) {
      await type(text);
      await press(() => button("Send"));
    }
    assert.deepEqual([field()!.value, sheet().includes("Not sent")], ["", false]);
    assert.deepEqual(first!.messages.items.map(({ content }) => content.state === "visible" && content.body), ["Friday at noon"]);
  });

  it("does not come back if its new wording arrived after the artifact was left, which takes nothing else away", async () => {
    for (const [next, kept] of [[[], []], [["Ship it on Monday"], ["create Ship it on Monday"]], [["", "Another one"], ["create Another one"]]]) {
      let first: Awaited<ReturnType<Create>> | undefined;
      const sample = sampleComments(), { promise, resolve } = Promise.withResolvers<void>();
      const { server } = creating(async (_, ...given) => {
        if (first) { await promise; return first; }
        first = await sample.create(...given);
        throw new Error("No answer");
      }, { ...sample });
      await open(server);
      await type("Ship it");
      await press(() => button("Send"));
      await type("Ship it on Friday");
      await press(() => button("Send"));
      await press(() => row("Priya Nair"));
      await type("Ship it on Friday");
      await leave();
      await open(server);
      for (const text of next!) await type(text);
      await leave();
      await act(async () => resolve());
      await settle();
      assert.deepEqual(drafts(server).sort(), [...kept!, "reply Ship it on Friday"]);
      assert.deepEqual(first!.messages.items.map(({ content }) => content.state === "visible" && content.body), ["Ship it on Friday"]);
    }
  });

  it("still says why it was not sent after a reply went out, until it is on its way again", async () => {
    let answer: () => ReturnType<Create> = async () => { throw refusal(429); };
    await open(creating(() => answer()).server);
    await type(" ");
    assert.equal(field()!.value, " ");
    await type("Ship it");
    await press(() => button("Send"));
    await press(() => row("Priya Nair"));
    assert.doesNotMatch(sheet(), /Not sent/);
    await type("Yes");
    await press(() => button("Send"));
    await press(() => button("Back to comments"));
    assert.equal(field()!.value, "Ship it");
    assert.match(sheet(), /Not sent\. Try again\./);
    answer = () => new Promise(() => {});
    await press(() => button("Send"));
    assert.doesNotMatch(sheet(), /Not sent/);
  });

  it("leaves the field of a later visit too as soon as the server has it", async () => {
    const { promise, resolve } = Promise.withResolvers<void>(), { server } = creating(async (sample, ...given) => { await promise; return sample.create(...given); });
    await open(server);
    await type("Ship it");
    await press(() => button("Send"));
    await leave();
    await open(server);
    assert.equal(field()!.value, "Ship it");
    resolve();
    await settle();
    assert.equal(field()!.value, "");
    await leave();
    assert.deepEqual(drafts(server), []);
  });

  it("says why it was not sent also after the comments were closed meanwhile", async () => {
    for (const again of ["before", "after"]) {
      const { promise, reject } = Promise.withResolvers<never>();
      await open(creating(() => promise).server);
      await type("Ship it");
      await press(() => button("Send"));
      await act(async () => show(false));
      if (again === "before") await act(async () => show(true));
      await act(async () => reject(refusal(429)));
      await settle();
      if (again === "after") await act(async () => show(true));
      await settle();
      assert.deepEqual([field()!.value, sheet().includes("Not sent. Try again.")], ["Ship it", true], again);
      await leave();
    }
  });

  it("does not say so of the same words that are written anew", async () => {
    await open(creating(async () => { throw refusal(429); }).server);
    await type("Ship it");
    await press(() => button("Send"));
    assert.match(sheet(), /Not sent/);
    await type("");
    await type("Ship it");
    assert.doesNotMatch(sheet(), /Not sent/);
  });

  it("is brought into sight only once its new wording is sent too", async () => {
    viewSize = { ...viewSize, y: 70 };
    let first: Awaited<ReturnType<Create>> | undefined, fails = true;
    const sample = sampleComments(), { server } = creating(async (_, ...given) => {
      if (first) return first;
      first = await sample.create(...given);
      throw new Error("No answer");
    }, { ...sample, async send(...given) { if (fails) throw refusal(429); return sample.send(...given); } });
    await open(server);
    const above: Element[] = [], top = () => above.some(each => each.scrollTop === 70);
    for (let each = row("Jonas Weber")?.parentElement; each; each = each.parentElement) above.push(each);
    for (const each of above) each.scrollTop = 300;
    await type("Ship it");
    await press(() => button("Send"));
    await type("Ship it on Friday");
    await press(() => button("Send"));
    await act(async () => refresh());
    await settle();
    assert.deepEqual([field()!.value, top()], ["Ship it on Friday", false]);
    assert.match(sheet(), /Not sent/);
    fails = false;
    await press(() => button("Send"));
    assert.deepEqual([field()!.value, top()], ["", true]);
    viewSize = { ...viewSize, y: 0 };
  });

  it("is not said to be sent if the comments do not load after a no", async () => {
    let offline = false;
    const { server, sample } = creating(async () => { offline = true; throw refusal(403); });
    await open({ ...server, async list(...asked) { if (offline) throw new Error("No route"); return sample.list(...asked); } });
    await type("Ship it");
    await press(() => button("Send"));
    assert.match(sheet(), /Not sent/);
    assert.doesNotMatch(sheet(), /was sent/);
  });

  it("goes out below the list after the open thread is gone", async () => {
    let gone = false;
    const sample = sampleComments(), { server, sent } = creating(undefined, {
      async list(...asked) { const page = await sample.list(...asked); return gone ? { ...page, items: page.items.filter(({ thread }) => thread.id !== "split") } : page; },
      async thread(id) { if (gone) throw refusal(404); return sample.thread(id); },
    });
    await open(server);
    await press(() => row("Priya Nair"));
    gone = true;
    await act(async () => refresh());
    await settle();
    assert.equal(label(), "Add a comment");
    await type("New topic");
    await press(() => button("Send"));
    assert.deepEqual([sent.map(({ body }) => body), field()!.value], [["New topic"], ""]);
  });

  it("says over another thread that it was not sent, and is still below the list", async () => {
    const { promise, reject } = Promise.withResolvers<never>();
    await open(creating(() => promise).server);
    await type("Ship it");
    await press(() => button("Send"));
    await press(() => row("Jonas Weber"));
    await type("Other");
    assert.equal(canSend(), false, "one at a time");
    await act(async () => reject(new Error("No route")));
    await settle();
    assert.match(sheet(), /Your comment was not sent\. It is still below the list\./);
    assert.equal(field()!.value, "Other");
    await type("Ship it");
    assert.doesNotMatch(sheet(), /Not sent/);
    await press(() => button("Back to comments"));
    assert.equal(field()!.value, "Ship it");
    assert.match(sheet(), /Not sent\. No answer from the server\./);
  });

  it("goes with all comments if nobody is signed in any more, and says that it was sent if the list does not load", async () => {
    await open(creating(async () => { throw refusal(401); }).server);
    await type("Ship it");
    await press(() => button("Send"));
    assert.match(sheet(), /You can’t read these comments/);
    assert.equal(field(), null);
    await leave();
    let offline = false;
    const { server, sample } = creating(async (all, ...given) => { offline = true; return all.create(...given); });
    await open({ ...server, async list(...asked) { if (offline) throw new Error("No route"); return sample.list(...asked); } });
    await type("Ship it");
    await press(() => button("Send"));
    assert.match(sheet(), /Your comment was sent\. It appears when the comments load again\./);
  });

  it("can name somebody", async () => {
    const texts: Parameters<Create>[1][] = [];
    await open(creating((sample, ...given) => { texts.push(given[1]); return sample.create(...given); }).server);
    await type("@Jo");
    await settle(200);
    await press(() => button("Mention Jonas Weber"));
    await press(() => button("Send"));
    assert.deepEqual(texts.map(({ body, mentions }) => [body, mentions.map(({ userId }) => userId)]), [["@Jonas Weber", ["jonas-weber"]]]);
  });

  describe("on a place that the person chooses", () => {
    const place = { kind: "html", schemaVersion: 1, filePath: "index.html", selector: "#chart", quote: { exact: "Net revenue" }, viewport: { width: 390, height: 700 } } as const, name = "Comment on a place";
    const free = () => button(name)?.getAttribute("aria-disabled") !== "true";
    /** As the screen does it: the comments go, and come back with the place. */
    const chooses = async (anchor: Parameters<typeof comments.place>[0] = place) => { let takes = false; await act(async () => { show(false); }); await act(async () => { takes = comments.place(anchor, true); show(true); }); await settle(); return takes; };

    it("has a button beside the field, not for a reply, nor for who may not write, nor without pages", async () => {
      await open(creating().server);
      await press(() => button(name));
      assert.equal(picks, 1);
      await press(() => row("Priya Nair"));
      assert.equal(button(name), undefined);
      await leave();
      await open(creating(undefined, { access: () => rights({ canCreate: false }) }).server);
      assert.equal(button(name), undefined);
      await leave();
      await open(creating().server, "none");
      assert.deepEqual([button(name), Boolean(field())], [undefined, true]);
    });

    it("has it in words too while there is no comment at all and no place yet", async () => {
      const words = () => [...document.querySelectorAll("[role=button]")].filter(each => each.textContent === name);
      for (const [kind, expected] of [["none", 1], [undefined, 0]] as const) {
        await open({ ...sampleComments(kind) });
        assert.equal(words().length, expected);
        if (expected) {
          await press(() => words()[0]);
          await chooses();
          assert.deepEqual([words().length, sheet().includes("No comments yet")], [0, true]);
        }
        await leave();
      }
      assert.equal(picks, 1);
    });

    it("takes along what is written, wherever that was, and a draft keeps it", async () => {
      const { server, sent } = creating();
      await open(server);
      await type("Which one?");
      assert.equal(await chooses(), true);
      assert.deepEqual([field()!.value, sheet().includes("Net revenue")], ["Which one?", true]);
      await chooses({ ...place, selector: "table", quote: { exact: "By product" } });
      assert.deepEqual([field()!.value, sheet().includes("By product")], ["Which one?", true]);
      await leave();
      await open(server);
      assert.deepEqual([field()!.value, sheet().includes("By product"), drafts(server).length], ["Which one?", true, 1]);
      await press(() => button("Send"));
      assert.deepEqual([sent.map(({ anchor }) => anchor.kind === "html" && anchor.selector), drafts(server)], [["table"], []]);
    });

    it("can be about the whole artifact after all", async () => {
      const { server, sent } = creating();
      await open(server);
      await chooses();
      await type("All of it");
      await act(async () => { show(false); comments.whole(); show(true); });
      await settle();
      assert.equal(field()!.value, "All of it");
      await press(() => button("Send"));
      assert.equal(sent[0]!.anchor.kind, "document");
    });

    it("cannot be chosen for one that is on its way or that the server may have", async () => {
      const { promise, reject } = Promise.withResolvers<never>();
      await open(creating(() => promise).server);
      await type("Friday");
      assert.equal(free(), true);
      await press(() => button("Send"));
      assert.equal(free(), false);
      assert.equal(comments.place(place, true), false);
      await act(async () => reject(new Error("No answer")));
      await settle();
      assert.deepEqual([free(), field()!.value], [false, "Friday"]);
      assert.equal(comments.place(place, true), false);
    });

    it("begins with the field, and only then", async () => {
      for (const expected of [true, false]) {
        focused = expected;
        await open(creating().server);
        assert.equal(document.activeElement === field(), expected);
        await leave();
      }
    });

    it("begins with the field on Android once the sheet's window is in front, or the keyboard would not come", async t => {
      const system = Platform.OS;
      t.after(() => { Platform.OS = system; });
      Platform.OS = "android";
      for (const expected of [true, false]) {
        focused = expected;
        await open(creating().server);
        assert.notEqual(document.activeElement, field());
        await settle(320);
        assert.equal(document.activeElement === field(), expected);
        await leave();
      }
    });
  });

  describe("that the artifact's page asks for", () => {
    const chart = { kind: "html", schemaVersion: 1, selector: "#chart", quote: { exact: "Net \u202erevenue\nby region" }, viewport: { width: 390, height: 700 } } as const, table = { ...chart, selector: "table", quote: { exact: "By product" } };
    const whole = "Comment on the whole artifact", asks = async (target?: typeof chart | typeof table, file = "index.html") => {
      let opens = false;
      await act(async () => { show(false); });
      await act(async () => { opens = comments.place(target ? { ...target, filePath: file } : { kind: "document", schemaVersion: 1, filePath: file }); if (opens) show(true); });
      await settle();
      return opens;
    };
    const send = () => press(() => button("Send")), about = (sent: { body: string; anchor: { selector?: string; kind: string; filePath: string } }[]) => sent.map(({ body, anchor }) => `${body}: ${anchor.selector ?? anchor.kind} in ${anchor.filePath}`);

    it("says which place it is about, goes there, and the next one is about the whole artifact", async () => {
      const { server, sent } = creating();
      await open(server);
      assert.equal(button(whole), undefined);
      assert.equal(await asks(chart, "more/a.html"), true);
      assert.match(sheet(), /Net revenue by region/);
      // A screen reader goes straight to the field.
      assert.deepEqual([label(), field()!.value], ["Add a comment, Net revenue by region, more/a.html", ""]);
      await type("Which one?");
      await send();
      assert.deepEqual([about(sent), button(whole)], [["Which one?: #chart in more/a.html"], undefined]);
      await type("All good");
      await send();
      assert.deepEqual([about(sent)[1], label()], ["All good: document in index.html", "Add a comment"]);
      // A whole file is named too, if it is not the first one.
      await asks(undefined, "more/a.html");
      assert.match(sheet(), /more\/a\.html/);
      await asks();
      assert.equal(button(whole), undefined);
    });

    it("shows the file beside the words of the place if the artifact does not open with it", async () => {
      await open(creating().server);
      const long = { ...chart, quote: { exact: "Net revenue ".repeat(40) } };
      for (const [target, file, shown] of [[chart, "index.html", false], [chart, "a.html", true], [chart, "b.html", true], [long, "a.html", true], [undefined, "b.html", true]] as const) {
        await asks(target as typeof chart, file);
        assert.equal(sheet().includes(file), shown);
      }
    });

    it("stays about the whole artifact once the person has said so, also after the artifact was left", async () => {
      const { server, sent } = creating();
      await open(server);
      await asks(chart);
      await type("Moved");
      await press(() => button(whole));
      await leave();
      await open(server);
      assert.deepEqual([field()!.value, button(whole)], ["Moved", undefined]);
      await send();
      assert.deepEqual(about(sent), ["Moved: document in index.html"]);
    });

    it("waits for the server to say whether the person may write, and gives them no field if not", async () => {
      for (const canCreate of [true, false]) {
        const { promise, resolve } = Promise.withResolvers<void>();
        const { server } = creating(undefined, { access: async () => { await promise; return rights({ canCreate }); } });
        await open(server);
        assert.equal(await asks(chart), true);
        await act(async () => resolve());
        await settle();
        assert.deepEqual([Boolean(field()), sheet().includes("Net revenue by region")], [canCreate, canCreate]);
        await leave();
      }
    });

    it("leaves what was begun about something else as it was, also after the artifact was left", async () => {
      const { server, sent } = creating();
      await open(server);
      await type("About all");
      await asks(chart);
      assert.equal(field()!.value, "");
      await type("About the chart");
      await asks(table);
      await type("About the table");
      await asks(chart);
      assert.equal(field()!.value, "About the chart");
      await leave();
      await open(server);
      for (const text of ["About the chart", "About the table", "About all"]) {
        await settle();
        const { value } = field()!;
        assert.ok(value, text);
        await send();
      }
      assert.deepEqual(about(sent).sort(), ["About all: document in index.html", "About the chart: #chart in index.html", "About the table: table in index.html"]);
      assert.deepEqual([field()!.value, drafts(server)], ["", []]);
    });

    it("keeps its place while the person erases and writes, until they leave the place or close the comments with nothing written", async () => {
      const { server, sent } = creating();
      await open(server);
      await asks(chart);
      await type("Oh");
      await type("");
      assert.match(sheet(), /Net revenue by region/);
      await type("Move this");
      await press(() => button(whole));
      assert.deepEqual([field()!.value, button(whole)], ["Move this", undefined]);
      await send();
      assert.deepEqual(about(sent), ["Move this: document in index.html"]);
      await asks(chart);
      await act(async () => show(false));
      await act(async () => show(true));
      await settle();
      assert.deepEqual([button(whole), field()!.readOnly], [undefined, false]);
      await type("All of it");
      await send();
      assert.equal(about(sent)[1], "All of it: document in index.html");
    });

    it("stays at its place if the server may have it there, and is sent once with another text beside it", async () => {
      let step = 0;
      const first: Awaited<ReturnType<Create>>[] = [], edits: string[] = [], sample = sampleComments();
      const { server } = creating(async (_, ...given) => {
        if (step++ === 0) { first.push(await sample.create(...given)); throw new Error("No answer"); }
        return given[0].anchor.kind === "html" ? first[0]! : sample.create(...given);
      }, { ...sample, async send(target, text, id) {
        edits.push(`${target.kind} ${text.body}`);
        if (edits.length === 1) throw new Error("No route");
        return sample.send(target, text, id);
      } });
      await open(server);
      await type("About all");
      await asks(chart);
      await type("Ship it");
      await send();
      assert.deepEqual([/Net revenue by region/.test(sheet()), button(whole)], [true, undefined]);
      await type("Ship it on Friday");
      await send();
      // Another place has to wait: this is a new wording of a comment that is there.
      assert.equal(await asks(table), true);
      assert.equal(field()!.value, "Ship it on Friday");
      await leave();
      assert.deepEqual(drafts(server).sort(), ["create About all", "create Ship it on Friday"]);
      await open(server);
      assert.equal(field()!.value, "Ship it on Friday");
      await send();
      assert.deepEqual(edits, ["edit Ship it on Friday", "edit Ship it on Friday"]);
      assert.equal(field()!.value, "About all");
      await leave();
      assert.deepEqual(drafts(server), ["create About all"]);
    });

    it("does not open while the last one is on its way, nor for somebody who may not read the comments", async () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      await open(creating(async (sample, ...given) => { await promise; return sample.create(...given); }).server);
      await type("Ship it");
      await act(async () => button("Send")!.click());
      assert.equal(await asks(chart), false);
      await act(async () => resolve());
      await settle();
      await leave();
      await open(creating(undefined, { access: () => rights({ canRead: false }) }).server);
      assert.equal(await asks(chart), false);
    });
  });
});

describe("a comment that is there", () => {
  const menus = () => [...document.querySelectorAll("nav")].map(each => each.textContent!.replace("More emoji", "").replace(/[^a-z]/gi, "")).filter(text => /^(Edit)?(Delete)?$/.test(text));
  const question = () => document.querySelector("[role=alertdialog]"), answer = (name: string) => press(() => [...question()!.querySelectorAll("button")].find(each => each.textContent === name)!);
  const label = () => field()?.getAttribute("aria-label"), canSave = () => button("Save")!.getAttribute("aria-disabled") !== "true";
  const mine = "Yes. I will put both numbers in this line.";
  const split = async (server: CommentServer) => { await open(server); await press(() => row("Priya Nair")); };
  /** A server that notes what it is asked to delete. */
  function deleting(remove: (sample: CommentServer, ...given: Parameters<CommentServer["remove"]>) => Promise<unknown>, change: Partial<CommentServer> = {}) {
    const sample = sampleComments(), asked: string[] = [];
    return { sample, asked, server: { ...sample, ...change, remove(...given) { asked.push(`${given[1].id} ${given[1].revision}`); return remove(sample, ...given); } } as CommentServer };
  }

  it("has the menu only with what the server lets this person do", async () => {
    await split(sampleComments());
    assert.deepEqual(menus(), ["", "EditDelete", ""]);
    await leave();
    // A moderator, and somebody who may do nothing any more.
    for (const [grants, names] of [[{ canEdit: false, canDelete: true }, ["Delete", "Delete", "Delete"]], [{ canEdit: false, canDelete: false }, []]] as const) {
      const sample = sampleComments(), granted = <T extends { messages: { items: { id: string }[] }; permissions: { messages: object } }>(each: T) => ({ ...each, permissions: { ...each.permissions, messages: Object.fromEntries(each.messages.items.map(({ id }) => [id, grants])) } });
      await split({ ...sample, thread: async id => granted(await sample.thread(id)), async list(...given) { const page = await sample.list(...given); return { ...page, items: page.items.map(granted) }; } });
      assert.deepEqual(menus().filter(Boolean), names);
      await leave();
    }
  });

  it("is changed in the field, and what was begun as a reply waits for that", async () => {
    const { server, sent } = answering((sample, ...given) => sample.send(...given));
    await split(server);
    await type("Half a reply");
    await press(() => button("Edit"));
    assert.deepEqual([label(), field()!.value, canSave()], ["Edit comment", mine, true]);
    assert.equal(document.querySelectorAll("[role=dialog] [aria-selected=true]:not([role=button])").length, 1);
    await type("Yes, both numbers.");
    await press(() => button("Save"));
    assert.deepEqual(sent.map(({ kind, body }) => `${kind} ${body}`), ["edit Yes, both numbers."]);
    assert.match(sheet(), /\(you\)1h · editedYes, both numbers\./);
    assert.deepEqual([label(), field()!.value], ["Reply", "Half a reply"]);
    assert.equal(document.querySelectorAll("[role=dialog] [aria-selected=true]:not([role=button])").length, 0);
  });

  it("stays as it was after the cross, and nothing goes out without a change", async () => {
    const { server, sent } = answering((sample, ...given) => sample.send(...given));
    await split(server);
    for (const [text, name] of [["Something else", "Cancel"], [`${mine} `, "Save"]] as const) {
      await press(() => button("Edit"));
      // The field can be emptied on the way to another wording.
      await type("");
      assert.deepEqual([label(), canSave()], ["Edit comment", false]);
      await type(text);
      await press(() => button(name));
      assert.deepEqual([label(), field()!.value, sent], ["Reply", "", []]);
      assert.ok(sheet().includes(mine));
      assert.deepEqual(server.drafts("alex", "report").read(), []);
    }
  });

  it("never takes what was typed for the reply, nor the other way round, however late the phone says it", async () => {
    // A phone says what is in the field a moment later, also after a tap on a button: its last letters, or a word that it corrected.
    const say = (from: HTMLTextAreaElement, text: string) => { Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!.call(from, text); from.dispatchEvent(new window.Event("input", { bubbles: true })); };
    for (const drawn of [false, true]) for (const name of ["Cancel", "Save"]) {
      const { server, sent } = answering((sample, ...given) => sample.send(...given));
      await split(server);
      await type("Half a reply");
      const late = async (button_: string, text: string) => {
        const from = field()!;
        if (drawn) { await press(() => button(button_)); await act(async () => say(from, text)); }
        else await act(async () => { button(button_)!.click(); say(from, text); });
        await settle();
      };
      await late("Edit", "Half a reply!");
      assert.deepEqual([label(), field()!.value], ["Edit comment", mine]);
      await type("Both numbers");
      await late(name, "Both numbers!");
      assert.deepEqual([label(), field()!.value], ["Reply", "Half a reply"], `${name} ${drawn}`);
      assert.deepEqual(sent.map(({ body }) => body), name === "Save" ? ["Both numbers"] : []);
      await type("Half a reply, and more");
      assert.ok(sheet().includes(name === "Save" ? "Both numbers" : mine));
      await leave();
    }
  });

  it("hands the focus from the reply to the edit without a moment between, or an iPhone's keyboard goes and comes back", async t => {
    const system = Platform.OS;
    t.after(() => { Platform.OS = system; });
    Platform.OS = "ios";
    const { server } = answering((sample, ...given) => sample.send(...given));
    await split(server);
    await type("Half a reply");
    await act(async () => field()!.focus());
    const reply = field()!, seen: (Element | null)[] = [];
    const watch = () => { if (seen.at(-1) !== document.activeElement) seen.push(document.activeElement); };
    // What holds the focus right after each change of the page.
    const changes = new window.MutationObserver(watch);
    changes.observe(document.body, { childList: true, subtree: true });
    for (const kind of ["focusin", "focusout"]) document.addEventListener(kind, () => queueMicrotask(watch));
    await press(() => button("Edit"));
    assert.equal(document.activeElement, reply);
    // Late words of the reply are heard by nobody.
    await act(async () => { Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!.call(reply, "Half a reply!"); reply.dispatchEvent(new window.Event("input", { bubbles: true })); });
    await settle(400);
    changes.disconnect();
    assert.ok(!reply.isConnected);
    assert.deepEqual([label(), field()!.value], ["Edit comment", mine]);
    assert.equal(document.activeElement, field());
    assert.ok(!seen.includes(document.body), "the focus was nowhere for a moment");
  });

  it("keeps the change that was not saved, also after the artifact was left", async () => {
    for (const [cause, words] of [[new Error("No answer"), "No answer from the server. The change may have been saved."], [refusal(500), "Could not save the change."]] as const) {
      let fails = true;
      const { server } = answering((sample, ...given) => { if (fails) throw cause; return sample.send(...given); });
      await split(server);
      await press(() => button("Edit"));
      await type("Yes, both numbers.");
      await press(() => button("Save"));
      assert.ok(sheet().includes(words), sheet());
      await leave();
      await split(server);
      assert.deepEqual([label(), field()!.value], ["Edit comment", "Yes, both numbers."]);
      fails = false;
      await press(() => button("Save"));
      assert.match(sheet(), /editedYes, both numbers\./);
      assert.deepEqual([label(), field()!.value], ["Reply", ""]);
      await leave();
    }
  });

  it("can only be copied from the field once it was deleted meanwhile, or may not be changed any more", async () => {
    for (const [change, words] of [
      [(row: CommentThreadDetail) => { row.messages.items[1]!.content = { state: "deleted", deletedAt: 1, deletedBy: "priya" }; }, "This comment was deleted."],
      [(row: CommentThreadDetail) => { row.permissions.messages[row.messages.items[1]!.id] = { canEdit: false, canDelete: false }; }, "You can’t change this comment any more."],
    ] as const) {
      const sample = sampleComments();
      let isChanged = false;
      const changed = (each: CommentThreadDetail) => { const copy = structuredClone(each); if (isChanged && copy.thread.id === "split") change(copy); return copy; };
      const { server } = answering(async () => { isChanged = true; throw refusal(403); }, { thread: async id => changed(await sample.thread(id)), async list(...given) { const page = await sample.list(...given); return { ...page, items: page.items.map(changed) }; } });
      await split(server);
      await press(() => button("Edit"));
      await type("Yes, both numbers.");
      await press(() => button("Save"));
      assert.ok(sheet().includes(words), sheet());
      assert.deepEqual([field()!.value, canSave()], ["Yes, both numbers.", false]);
      await press(() => button("Cancel"));
      assert.deepEqual([label(), field()!.value], ["Reply", ""]);
      await leave();
    }
  });

  it("is deleted only after the question, which says what stays", async () => {
    const { server, asked } = deleting((sample, ...given) => sample.remove(...given));
    await split(server);
    await press(() => button("Edit"));
    await act(async () => field()!.focus());
    await press(() => button("Delete"));
    assert.match(question()!.textContent!, /^Delete this comment\?You can’t undo this\./);
    // An iPhone would give the keyboard back after the question, and leave it there.
    assert.notEqual(document.activeElement, field());
    await answer("Cancel");
    assert.deepEqual([question(), asked, document.activeElement === field()], [null, [], false]);
    await press(() => button("Delete"));
    await answer("Delete");
    assert.deepEqual(asked, ["split-1 1"]);
    assert.match(sheet(), /\(you\)1hThis comment was deleted\./);
    assert.ok(!sheet().includes(mine));
    assert.deepEqual([menus(), label(), announced.at(-1)], [["", ""], "Reply", "This comment was deleted."]);
  });

  it("says that the replies stay only if there are some", async () => {
    for (const [replies, words] of [[false, /undo this/], [true, /The replies stay\./]] as const) {
      const sample = sampleComments();
      await open(sample);
      await type("Ship it");
      await press(() => button("Send"));
      await press(() => row("Alex Morgan"));
      if (replies) { await type("Now"); await press(() => button("Send")); }
      await press(() => button("Delete"));
      assert.match(question()!.textContent!, words);
      await answer("Cancel");
      await leave();
    }
  });

  it("is gone also if the answer to that was lost, or somebody was faster", async () => {
    for (const status of [403, 404, 409]) {
      const { server } = deleting(async (sample, ...given) => { await sample.remove(...given); throw refusal(status); });
      await split(server);
      await press(() => button("Delete"));
      await answer("Delete");
      assert.match(sheet(), /This comment was deleted\./);
      assert.doesNotMatch(sheet(), /any more|gone|Try again|Somebody/);
      await leave();
    }
  });

  it("stays with a word about why it was not deleted, and can be deleted again", async () => {
    for (const [cause, words] of [[new Error("No answer"), "No answer from the server. Try again."], [refusal(500), "The server had a problem."], [refusal(409), "Somebody changed this comment. Try again."], [refusal(403), "You can’t do that any more."]] as const) {
      let fails = true;
      const { server, asked } = deleting(async (sample, ...given) => { if (fails) throw cause; return sample.remove(...given); });
      await split(server);
      await press(() => button("Delete"));
      await answer("Delete");
      assert.ok(sheet().includes(words), sheet());
      assert.ok(sheet().includes(mine));
      fails = false;
      const again = button("Try again");
      assert.equal(Boolean(again), !("status" in cause) || cause.status === 500);
      if (again) {
        await press(() => again);
        assert.equal(asked.length, 2);
        assert.match(sheet(), /This comment was deleted\./);
      }
      await leave();
    }
  });

  /** A server with copies of its own, like a real one, that takes a change only for the wording that the phone has read. `now` is how it has the comment. */
  function careful(change: Partial<CommentServer> = {}) {
    const sample = sampleComments(), now = async () => (await sample.thread("split")).messages.items[1]!, asked: string[] = [];
    const isRead = async ({ revision }: CommentMessage) => { if ((await now()).revision !== revision) throw refusal(409); };
    const other = async (body: string) => { const thread = await sample.thread("split"); await sample.send({ kind: "edit", thread, message: thread.messages.items[1]! }, { body, format: "plain", mentions: [], images: [] }, "other"); };
    const server: CommentServer = { ...sample, thread: async id => structuredClone(await sample.thread(id)), list: async (...given) => structuredClone(await sample.list(...given)),
      async send(target, text, id) {
        if (target.kind === "edit") { asked.push(`${text.body} ${target.message.revision}`); await isRead(target.message); }
        return structuredClone(await sample.send(target, text, id));
      },
      async remove(thread, message) { asked.push(`delete ${message.revision}`); await isRead(message); return sample.remove(thread, message); }, ...change };
    return { server, asked, now, other };
  }
  const reload = async () => { await act(async () => refresh()); await settle(); };

  it("is not deleted in another wording than the one that the question was about", async () => {
    const { server, asked, now, other } = careful();
    await split(server);
    await press(() => button("Delete"));
    await other("Changed on the laptop");
    await reload();
    assert.ok(sheet().includes("Changed on the laptop"));
    await answer("Delete");
    assert.deepEqual([asked, (await now()).content.state], [["delete 1"], "visible"]);
    assert.match(sheet(), /Somebody changed this comment\. Try again\./);
    await press(() => button("Delete"));
    await answer("Delete");
    assert.deepEqual([asked[1], (await now()).content.state], ["delete 2", "deleted"]);
  });

  it("leaves what was typed in its field while it was being deleted, also after the artifact was left", async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    const { server } = deleting(async (sample, ...given) => { await promise; return sample.remove(...given); });
    await split(server);
    await press(() => button("Delete"));
    await answer("Delete");
    await press(() => button("Edit"));
    await type("A long new wording");
    await act(async () => resolve());
    await settle();
    for (const again of [false, true]) {
      if (again) { await leave(); await split(server); }
      assert.match(sheet(), /\(you\)1hThis comment was deleted\./);
      assert.deepEqual([label(), field()!.value, canSave()], ["Edit comment", "A long new wording", false]);
    }
    await press(() => button("Cancel"));
    assert.deepEqual([label(), field()!.value, server.drafts("alex", "report").read()], ["Reply", "", []]);
  });

  it("asks the server about the old wording too once a change may have been saved", async () => {
    const { server, asked, now } = careful(), { send } = server;
    let isLost = true;
    server.send = async (...given) => { const answer = await send(...given); if (isLost) throw new Error("No answer"); return answer; };
    // The person goes on in the field, or gives up and begins again.
    for (const again of [false, true]) {
      const { revision } = await now();
      isLost = true;
      await split(server);
      await press(() => button("Edit"));
      await type("Not for everybody");
      await press(() => button("Save"));
      isLost = false;
      if (again) { await press(() => button("Cancel")); await press(() => button("Edit")); }
      await type(mine);
      await press(() => button("Save"));
      assert.deepEqual(asked.splice(0), [`Not for everybody ${revision}`, `${mine} ${revision}`]);
      assert.match(sheet(), /Latest saved comment:Not for everybody/);
      await press(() => button("Save mine"));
      const { content } = await now();
      assert.deepEqual([asked.splice(0), content.state === "visible" && content.body, label()], [[`${mine} ${revision + 1}`], mine, "Reply"]);
      // That is over: the next one goes out only with a change again.
      await press(() => button("Edit"));
      await press(() => button("Save"));
      assert.deepEqual([asked, label()], [[], "Reply"]);
      await leave();
    }
  });

  it("asks the server about the old wording too while an earlier change is still on its way", async () => {
    const { promise, resolve } = Promise.withResolvers<void>(), { server, asked, now } = careful(), { send } = server;
    server.send = async (...given) => { if (given[1].body === "Not for everybody") await promise; return send(...given); };
    await split(server);
    await press(() => button("Edit"));
    await type("Not for everybody");
    await act(async () => button("Save")!.click());
    await leave();
    await split(server);
    await type(mine);
    await press(() => button("Save"));
    await act(async () => resolve());
    await settle();
    const { content } = await now();
    assert.deepEqual([asked, content.state === "visible" && content.body], [[`${mine} 1`, "Not for everybody 1"], mine]);
  });

  it("asks the server about the old wording too if somebody changed the comment meanwhile", async () => {
    const { server, asked, other } = careful();
    await split(server);
    await press(() => button("Edit"));
    await other("Changed on the laptop");
    await reload();
    await press(() => button("Save"));
    assert.deepEqual(asked, [`${mine} 1`]);
    assert.match(sheet(), /Latest saved comment:Changed on the laptop/);
    await press(() => button("Keep the other"));
    assert.deepEqual([label(), asked.length], ["Reply", 1]);
  });
});

describe("a reaction", () => {
  const chips = () => [...document.querySelectorAll("[role=dialog] [role=button][aria-label*=reaction]")], shown = () => chips().map(each => `${each.textContent}${each.getAttribute("aria-selected") === "true" ? " mine" : ""}`);
  const chip = (emoji: string) => chips().find(each => each.textContent!.startsWith(emoji))!, inMenu = (emoji: string, at = 0) => [...document.querySelectorAll("nav")].filter(each => each.textContent!.includes("👍"))[at]!.querySelectorAll("button")[["👍", "❤️", "🎉", "👀", "🙏", "😄"].indexOf(emoji)]!;
  function reactingOn(react: (sample: CommentServer, ...given: Parameters<CommentServer["react"]>) => ReturnType<CommentServer["react"]>, change: (row: CommentThreadDetail) => CommentThreadDetail = row => row) {
    const sample = sampleComments(), asked: string[] = [];
    return { asked, server: { ...sample, thread: async id => change(await sample.thread(id)), async list(...given) { const page = await sample.list(...given); return { ...page, items: page.items.map(change) }; },
      react(...given) { asked.push(given.slice(1).join(" ")); return react(sample, ...given); } } as CommentServer };
  }
  const split = async (server: CommentServer) => { await open(server); await press(() => row("Priya Nair")); };

  it("is added and taken back with a tap on its count, or from the menu of the comment", async () => {
    const { server, asked } = reactingOn((sample, ...given) => sample.react(...given));
    await split(server);
    assert.deepEqual([shown(), chips().map(each => each.getAttribute("aria-label"))], [["👍2", "👀1 mine"], ["👍: 2 reactions", "👀: 1 reaction"]]);
    await press(() => chip("👍"));
    assert.deepEqual(shown(), ["👍3 mine", "👀1 mine"]);
    await press(() => chip("👀"));
    assert.deepEqual(shown(), ["👍3 mine"]);
    await press(() => inMenu("👍"));
    await press(() => inMenu("😄"));
    // The next comment has none yet.
    await press(() => inMenu("🎉", 1));
    assert.deepEqual(shown(), ["👍2", "😄1 mine", "🎉1 mine"]);
    assert.deepEqual(asked, ["split-0 👍 true", "split-0 👀 false", "split-0 👍 false", "split-0 😄 true", "split-1 🎉 true"]);
  });

  it("is there before the server answers, once, and goes back with a word about why if it is not taken", async () => {
    for (const [cause, words] of [[new Error("No answer"), "No answer from the server. Try again."], [refusal(500), "The server had a problem."], [refusal(409), "This comment can’t take another reaction from you."], [refusal(404), "This comment is gone."], [refusal(403), "You can’t do that any more."]] as const) {
      const { promise, reject } = Promise.withResolvers<never>(), { server, asked } = reactingOn(() => promise);
      await split(server);
      await press(() => chip("👍"));
      await press(() => chip("👍"));
      assert.deepEqual([shown(), asked.length], [["👍3 mine", "👀1 mine"], 1]);
      await act(async () => reject(cause));
      await settle();
      assert.deepEqual(shown(), ["👍2", "👀1 mine"]);
      assert.ok(sheet().includes(words), sheet());
      await leave();
    }
  });

  it("can only be seen by who may not answer, and not on a deleted comment", async () => {
    const { server, asked } = reactingOn((sample, ...given) => sample.react(...given), row => ({ ...row, permissions: { ...row.permissions, canReply: false, messages: {} } }));
    await split(server);
    await act(async () => (chip("👍") as HTMLElement).click());
    assert.deepEqual([shown(), asked, button("👍")], [["👍2", "👀1 mine"], [], undefined]);
    await leave();
    await split(reactingOn(() => Promise.reject(refusal(500)), row => ({ ...row, messages: { ...row.messages, items: row.messages.items.map(each => ({ ...each, content: { state: "deleted", deletedAt: 1, deletedBy: "alex" } as const })) } })).server);
    assert.deepEqual([shown(), button("👍")], [[], undefined]);
  });
});

describe("any other emoji", () => {
  const list = () => document.querySelector("[role=dialog] [role=dialog]"), search = () => list()!.querySelector("input")!;
  const inList = () => [...list()!.querySelectorAll<HTMLElement>("[role=button]")], emoji = (name: string) => inList().find(each => each.textContent === name)!;
  const headings = () => [...list()!.querySelectorAll("[role=heading]")].map(each => each.textContent);
  const chips = () => [...document.querySelectorAll("[role=dialog] [role=button][aria-label*=reaction]")].map(each => each.textContent);
  const find = (text: string) => act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(search(), text);
    search().dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  /** A server, what it was asked, and the list for the first comment of a thread. */
  async function all(react?: CommentServer["react"], change: (row: CommentThreadDetail) => CommentThreadDetail = row => row) {
    const sample = sampleComments(), asked: string[] = [];
    await open({ ...sample, async list(...given) { const page = await sample.list(...given); return { ...page, items: page.items.map(change) }; }, thread: async id => change(await sample.thread(id)),
      react(...given) { asked.push(given.slice(1).join(" ")); return (react ?? sample.react)(...given); } });
    await press(() => row("Priya Nair"));
    await press(() => button("More emoji"));
    return asked;
  }

  it("stands in its group, says its own name, and is added once with a tap, which closes the list", async () => {
    const asked = await all();
    assert.deepEqual(headings(), ["Smileys and people", "Animals and nature", "Food and drink", "Travel and places", "Activities", "Objects", "Symbols", "Flags"]);
    assert.ok(inList().length > 1800);
    assert.ok(inList().every(each => each.getAttribute("aria-label") === each.textContent));
    await act(async () => { emoji("🧇").click(); emoji("🧇").click(); });
    await settle();
    assert.deepEqual([list(), asked, chips()], [null, ["split-0 🧇 true"], ["👍2", "👀1", "🧇1"]]);
  });

  it("is marked if the person has it already, and a tap takes it back", async () => {
    const asked = await all();
    assert.deepEqual(inList().filter(each => each.getAttribute("aria-selected") === "true").map(each => each.textContent), ["👀"]);
    await press(() => emoji("👀"));
    assert.deepEqual([list(), asked, chips()], [null, ["split-0 👀 false"], ["👍2"]]);
  });

  it("is found by its words in any order, with accents or capitals, and the list begins anew the next time", async () => {
    await all();
    for (const [text, found] of [["waffle", ["🧇"]], [" Popper PARTY ", ["🎉"]], ["Piñata", ["🪅"]]] as const) {
      await find(text);
      assert.deepEqual(inList().map(each => each.textContent), found, text);
    }
    assert.deepEqual(headings(), ["Activities"]);
    await press(() => button("Close"));
    await press(() => button("More emoji"));
    assert.deepEqual([search().value, headings().length], ["", 8]);
  });

  it("says so if none has the words, also in letters that no word has", async () => {
    await all();
    for (const text of ["qqq", "сердце", "red qqq"]) {
      await find(text);
      assert.deepEqual([inList().length, list()!.textContent!.includes("No emoji found")], [0, true], text);
    }
    await find("");
    assert.equal(headings().length, 8);
  });

  it("goes again with a word about why if the server refuses it", async () => {
    const asked = await all(() => Promise.reject(refusal(409)));
    await press(() => emoji("🧇"));
    assert.deepEqual([asked.length, chips()], [1, ["👍2", "👀1"]]);
    assert.match(sheet(), /This comment can’t take another reaction from you\./);
  });

  it("leaves everything as it was if the person closes the list, or may not answer any more", async () => {
    let canReply = true;
    const asked = await all(undefined, row => ({ ...row, permissions: { ...row.permissions, canReply } }));
    await type("Half");
    await press(() => [...document.querySelectorAll<HTMLElement>("[role=dialog] [role=dialog] button")].find(each => each.getAttribute("aria-label") === "Close")!);
    assert.deepEqual([list(), asked, chips(), field()!.value], [null, [], ["👍2", "👀1"], "Half"]);
    await act(async () => field()!.focus());
    await press(() => button("More emoji"));
    // The keyboard of the reply would lie over the list.
    assert.deepEqual([field()!.value, document.activeElement === field()], ["Half", false]);
    canReply = false;
    await act(async () => refresh());
    await settle();
    assert.deepEqual([list(), button("More emoji"), asked], [null, undefined, []]);
  });
});

describe("what was begun and not sent", () => {
  const waiting = () => [...document.querySelectorAll("[role=dialog] [role=button][aria-label^='Draft, ']")].map(each => each.getAttribute("aria-label")!.slice(7));
  const draft = (text: string) => button(`Draft, ${text}`), cross = (text: string) => button(`Discard draft, ${text}`), label = () => field()?.getAttribute("aria-label");
  const question = () => document.querySelector("[role=alertdialog]"), answer = (name: string) => press(() => [...question()!.querySelectorAll("button")].find(each => each.textContent === name)!);
  const scope = { siteId: "report", versionId: "v4", entry: { kind: "main" } } as const, base = { schemaVersion: 1, filePath: "index.html" } as const;
  const chart: CommentAnchor = { ...base, kind: "html", selector: "#chart", quote: { exact: "The chart" }, viewport: { width: 390, height: 844 } }, whole: CommentAnchor = { ...base, kind: "document" };
  const text = (body: string, age: number, about: Partial<Draft>) => ({ kind: "reply", scope, body, requestId: null, updatedAt: Date.now() - age, ...about }) as Draft;
  const reply = (body: string, threadId = "split", age = 10) => text(body, age, { threadId }), change = (body: string, messageId = "split-1") => text(body, 20, { kind: "edit", threadId: "split", messageId, revision: 1 });
  const fresh = (body: string, anchor: CommentAnchor, age = 0, about: Partial<Draft> = {}) => text(body, age, { kind: "create", anchor, ...about });
  const kept = (server: CommentServer) => server.drafts("alex", "report").read().map(({ body }) => body).sort();
  /** A server beside a phone that has these, and what it was sent. */
  function having(drafts: Draft[], change: (sample: CommentServer) => Partial<CommentServer> = () => ({})) {
    const sent: string[] = [], sample = sampleComments();
    sample.drafts("alex", "report").write(drafts);
    const server: CommentServer = { ...sample, create(...given) { sent.push(given[1].body); return sample.create(...given); }, send(...given) { sent.push(given[1].body); return sample.send(...given); }, ...change(sample) };
    return { server, sent };
  }

  it("stands above the comments, but not what is in the field already, and only of this person here", async () => {
    const asked: string[] = [], { server, sent } = having([], () => ({ drafts: (person, site) => {
      asked.push(`${person} ${site}`);
      return own;
    } })), own = sampleComments().drafts("alex", "report");
    await open(server);
    assert.deepEqual([waiting(), document.querySelector("[aria-label=Drafts]")], [[], null]);
    own.write([fresh("In the field", whole), fresh("Is this\n before refunds?", chart, 5), reply("Both"), change("Yes, both.")]);
    await leave();
    await open(server);
    assert.deepEqual([field()!.value, waiting()], ["In the field", ["Is this before refunds?", "Both", "Yes, both."]]);
    assert.ok(document.querySelector("[aria-label=Drafts]")!.compareDocumentPosition(row("Sam Okafor")!) & Node.DOCUMENT_POSITION_FOLLOWING);
    assert.deepEqual([[...new Set(asked)], sent], [["alex report"], []]);
  });

  it("goes on in its thread after a tap, each of two there with its own text", async () => {
    const { server, sent } = having([reply("Both"), change("Yes, both.")]);
    await open(server);
    for (const [body, name] of [["Both", "Reply"], ["Yes, both.", "Edit comment"], ["Both", "Reply"]] as const) {
      await press(() => draft(body));
      assert.deepEqual([label(), field()!.value], [name, body]);
      assert.match(sheet(), /Can we split expansion/);
      await press(() => button("Back to comments"));
      assert.deepEqual(waiting().sort(), ["Both", "Yes, both."]);
    }
    await press(() => draft("Both"));
    await type("Both of them");
    await press(() => button("Send"));
    // The other one comes back after it.
    assert.deepEqual([sent, label(), field()!.value], [["Both of them"], "Edit comment", "Yes, both."]);
    await press(() => button("Back to comments"));
    assert.deepEqual(waiting(), ["Yes, both."]);
  });

  it("goes on in a resolved thread too, and can be sent there", async () => {
    const { server, sent } = having([reply("One more thing", "title")]);
    await open(server);
    await press(() => draft("One more thing"));
    assert.deepEqual([label(), field()!.value, Boolean(button("Reopen"))], ["Reply", "One more thing", true]);
    await press(() => button("Send"));
    assert.deepEqual([sent, field(), kept(server)], [["One more thing"], null, []]);
  });

  it("stays with its whole text if its thread is gone, and says so", async () => {
    const long = `${"A long answer. ".repeat(12)}\nThe end`, { server } = having([reply(long, "lost"), reply("Both")], sample => ({ thread: async id => { if (id === "lost") throw refusal(404); return sample.thread(id); } }));
    await open(server);
    const shown = () => draft(oneLine(long))!.textContent!;
    assert.ok(!shown().includes("\n"));
    await press(() => draft(oneLine(long)));
    assert.match(sheet(), /This discussion is no longer available with your current access\. Your draft is preserved\./);
    assert.ok(shown().endsWith(long));
    assert.deepEqual([kept(server).length, waiting().length, label()], [2, 2, "Add a comment"]);
    await press(() => cross(oneLine(long)));
    await answer("Discard");
    assert.deepEqual([kept(server), waiting()], [["Both"], ["Both"]]);
  });

  it("stays on the phone if the person may not read the comments any more", async () => {
    const { server } = having([reply("Both")], () => ({ thread: async () => { throw refusal(403); } }));
    await open(server);
    await press(() => draft("Both"));
    assert.match(sheet(), /You can’t read these comments/);
    assert.deepEqual([waiting(), kept(server)], [[], ["Both"]]);
  });

  it("can be tried again without an answer, and opens nothing once the comments were closed", async () => {
    let reads = () => Promise.reject<CommentThreadDetail>(new Error("No route"));
    const { server } = having([reply("Both")], () => ({ thread: () => reads() })), sample = sampleComments();
    await open(server);
    await press(() => draft("Both"));
    assert.match(sheet(), /No answer from the server\. Try again\./);
    const { promise, resolve } = Promise.withResolvers<CommentThreadDetail>();
    reads = () => promise;
    await press(() => draft("Both"));
    await act(async () => show(false));
    await act(async () => show(true));
    await act(async () => resolve(await sample.thread("split")));
    await settle();
    assert.deepEqual([label(), waiting()], ["Add a comment", ["Both"]]);
    await press(() => draft("Both"));
    assert.equal(field()!.value, "Both");
  });

  it("takes its turn in the field for a new comment, at its own place", async () => {
    const { server, sent } = having([fresh("About all", whole), fresh("About the chart", chart, 5)]);
    await open(server);
    assert.deepEqual([field()!.value, waiting()], ["About all", ["About the chart"]]);
    await press(() => draft("About the chart"));
    assert.deepEqual([field()!.value, label(), waiting()], ["About the chart", "Add a comment, The chart", ["About all"]]);
    await type("About this chart");
    await press(() => draft("About all"));
    assert.deepEqual([field()!.value, waiting()], ["About all", ["About this chart"]]);
    assert.deepEqual([kept(server), sent], [["About all", "About this chart"], []]);
  });

  const at = (versionId: string) => ({ scope: { ...scope, versionId } }), where = (server: CommentServer) => server.drafts("alex", "report").read().map(({ body, scope, anchor }) => [body, scope.versionId, anchor!.kind]);

  it("waits in the list if it is about a place in another version, older or newer, and a tap goes there", async () => {
    for (const other of ["v3", "v5"]) {
      visits = [];
      const { server, sent } = having([fresh("About the chart", chart, 0, at(other))]);
      await open(server);
      assert.deepEqual([field()!.value, label(), waiting()], ["", "Add a comment", ["About the chart"]]);
      await press(() => draft("About the chart"));
      assert.deepEqual([visits, field()!.value, waiting()], [[other], "", ["About the chart"]]);
      // What is written here meanwhile is another one.
      await type("Of this one");
      await leave();
      await open(server, other);
      assert.deepEqual([field()!.value, label()], ["Of this one", "Add a comment"]);
      await press(() => draft("About the chart"));
      assert.deepEqual([visits, field()!.value, label()], [[other], "About the chart", "Add a comment, The chart"]);
      assert.deepEqual([where(server).sort(), sent], [[["About the chart", other, "html"], ["Of this one", other, "document"]], []]);
      await leave();
    }
  });

  it("goes on in this version by itself if it was about the whole artifact in another one", async () => {
    const { server } = having([fresh("About all", whole, 0, at("v3"))]);
    await open(server);
    assert.deepEqual([field()!.value, waiting(), visits, where(server)], ["About all", [], [], [["About all", "v4", "document"]]]);
  });

  it("goes on about the whole artifact if the version of its place is gone, and says so, unless another text is there first", async () => {
    visited = "missing";
    const { server } = having([fresh("About all", whole), fresh("Of version 3", chart, 5, at("v3"))]);
    await open(server);
    await press(() => draft("Of version 3"));
    assert.match(sheet(), /Send or discard this comment first\. Your other draft is kept\./);
    assert.deepEqual([field()!.value, waiting()], ["About all", ["Of version 3"]]);
    await type("");
    await press(() => draft("Of version 3"));
    assert.match(sheet(), /That version is gone\. Your comment is about the whole artifact now\./);
    assert.deepEqual([field()!.value, label(), waiting(), where(server)], ["Of version 3", "Add a comment", [], [["Of version 3", "v4", "document"]]]);
  });

  it("stays as it is if its version does not open now, and says so", async () => {
    visited = "unreachable";
    const { server } = having([fresh("About the chart", chart, 0, at("v3"))]);
    await open(server);
    await press(() => draft("About the chart"));
    assert.match(sheet(), /Couldn’t open that version/);
    assert.deepEqual([field()!.value, waiting(), where(server)], ["", ["About the chart"], [["About the chart", "v3", "html"]]]);
  });

  it("is to be seen when the person comes back from its thread, also if they had scrolled", async () => {
    await open(having([]).server);
    const above: Element[] = [];
    for (let each = row("Jonas Weber")?.parentElement; each; each = each.parentElement) above.push(each);
    for (const each of above) each.scrollTop = 60;
    await press(() => row("Priya Nair"));
    await press(() => button("Back to comments"));
    assert.ok(above.every(each => each.scrollTop === 60));
    await press(() => row("Priya Nair"));
    await type("Both");
    assert.ok(above.every(each => each.scrollTop === 60));
    await press(() => button("Back to comments"));
    assert.deepEqual([waiting(), above.some(each => each.scrollTop === 0)], [["Both"], true]);
  });

  it("is thrown away only after the question, and does not come back", async () => {
    const { server, sent } = having([fresh("About all", whole), fresh("About the chart", chart, 5), reply("Both"), change("Yes, both.")]);
    await open(server);
    // The thread was open before, so its field knows both.
    await press(() => draft("Both"));
    await press(() => button("Back to comments"));
    await press(() => cross("Both"));
    assert.match(question()!.textContent!, /^Discard this draft\?You can’t undo this\./);
    await answer("Cancel");
    assert.deepEqual([question(), waiting().length], [null, 3]);
    await press(() => cross("Both"));
    await answer("Discard");
    await press(() => cross("About the chart"));
    await answer("Discard");
    assert.deepEqual([waiting(), field()!.value, kept(server)], [["Yes, both."], "About all", ["About all", "Yes, both."]]);
    await press(() => draft("Yes, both."));
    assert.equal(field()!.value, "Yes, both.");
    await leave();
    await open(server);
    assert.deepEqual([waiting(), field()!.value, kept(server), sent], [["Yes, both."], "About all", ["About all", "Yes, both."], []]);
  });

  it("does not wait while it is on its way, and does again if it was not sent", async () => {
    const { promise, reject } = Promise.withResolvers<never>(), { server } = having([], () => ({ send: () => promise }));
    await open(server);
    await press(() => row("Priya Nair"));
    await type("Both");
    await press(() => button("Send"));
    await press(() => button("Back to comments"));
    assert.deepEqual(waiting(), []);
    await act(async () => reject(new Error("No route")));
    await settle();
    assert.deepEqual(waiting(), ["Both"]);
  });

  it("is not thrown away if the phone cannot write, and says so", async () => {
    const { server } = having([reply("Both")]), store = server.drafts("alex", "report");
    server.drafts = () => ({ read: store.read, write() { throw new Error("Full"); } });
    await open(server);
    await press(() => cross("Both"));
    await answer("Discard");
    assert.match(sheet(), /Could not save the change\./);
    assert.deepEqual(waiting(), ["Both"]);
  });
});
