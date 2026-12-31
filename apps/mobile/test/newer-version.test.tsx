import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { Draft } from "@reslope/ui/comments/core/drafts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { DataProvider, type CommentServer, type Data } from "../src/data.ts";
import type { Picture } from "../src/pictures.ts";
import { sampleComments } from "../src/samples/comments.ts";
import { sampleData, team } from "../src/samples/data.ts";
import { ArtifactPage } from "../src/screens/artifact.tsx";
import { press } from "./press.ts";

const settle = (ms = 10) => act(() => new Promise(done => setTimeout(done, ms)));
const named = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=button]")].find(each => (each.getAttribute("aria-label") ?? each.textContent) === name && !each.closest("[aria-hidden=true]"));
const sheet = () => document.querySelector("[role=dialog]")?.textContent ?? "";
const field = () => document.querySelector("textarea") as unknown as HTMLTextAreaElement | null;
const canSend = () => named("Send")?.getAttribute("aria-disabled") !== "true" && !(named("Send") as HTMLButtonElement | undefined)?.disabled;
async function type(text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!.call(field(), text);
    field()!.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

describe("a newer version that comes while somebody writes a comment", () => {
  let root: Root, newest: string, cut: boolean, drafts: Draft[], sent: string[], asked: (string | undefined)[];
  /** Like the server's: the person may see only the newest version, and what `commentServer` says of an older one. */
  const serverOf = (): CommentServer => {
    const sample = sampleComments();
    return { ...sample, drafts: () => ({ read: () => drafts, write(next) { drafts = next; } }),
      access: async scope => ({ ...await sample.access(scope), canCreate: scope.versionId === newest }),
      create(target, ...rest) { sent.push(`${target.scope.versionId}: ${rest[0].body}`); return sample.create(target, ...rest); },
      send(target, ...rest) { sent.push(`${target.kind}: ${rest[0].body}`); return sample.send(target, ...rest); } };
  };
  let server: CommentServer;
  const page = () => <DataProvider value={{ ...sampleData, allowsHttp: false, setAllowsHttp() {}, openLibrary() {}, commentServer: () => server,
    previewAddress: async (_library, _slug, _signal, { version }) => {
      asked.push(version);
      return cut ? { ok: false, reason: "unreachable" } : version && version !== newest ? { ok: false, reason: "missing" } : { ok: true, address: { url: `https://team.example.test/api/preview/${newest}~key/`, versionId: newest, binding: "b", expiresAt: Date.now() + 1_800_000, uses: [] } };
    } } as Data}>
    <ArtifactPage library={team} slug="a" title="Title of a" kind="folder" onCopies={() => {}} onBack={() => {}} onLeave={() => {}} />
  </DataProvider>;
  async function comes() {
    await act(async () => {
      webView.told.onLoadStart!({} as never);
      webView.told.onLoadProgress!({ nativeEvent: { progress: 1 } } as never);
      (webView.told as { onPageEdges: (event: object) => void }).onPageEdges({ nativeEvent: { top: "#ffffff", bottom: "#ffffff" } });
    });
    await settle(30);
    if (named("Full screen")) await press(() => named("Full screen"));
  }
  /** The lists ask again when the app comes back, as they do every few seconds. */
  async function asksAgain() {
    for (const value of ["hidden", "visible"]) await act(async () => { Object.defineProperty(document, "visibilityState", { value, configurable: true }); document.dispatchEvent(new window.Event("visibilitychange")); await new Promise(done => setTimeout(done, 20)); });
  }
  const line = "There’s a newer version. New comments go there.", way = "Open the newer version";

  beforeEach(async () => {
    [newest, cut, drafts, sent, asked, server] = ["v4", false, [], [], [], serverOf()];
    root = createRoot(document.body.appendChild(document.createElement("main")));
    await act(async () => root.render(page()));
    await settle();
    await comes();
    await press(() => document.querySelector("[aria-label^='Show controls']"));
    await press(() => document.querySelector("[aria-label^='Comments']"));
    await settle();
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
  });

  it("leaves the text in its field, where it can be typed on, and one tap goes on with it in that version", async () => {
    await type("Why is Bas");
    newest = "v5";
    await asksAgain();
    assert.ok(sheet().includes(line), sheet());
    assert.deepEqual([field()!.value, canSend()], ["Why is Bas", false]);
    await type("Why is Basic 38");
    await press(() => named(way));
    await comes();
    assert.deepEqual([asked.at(-1), field()!.value, canSend(), sheet().includes(line)], [undefined, "Why is Basic 38", true, false]);
    await press(() => named("Send"));
    assert.deepEqual([sent, drafts], [["v5: Why is Basic 38"], []]);
  });

  it("says so too before anything is written, and takes no answer in a thread away", async () => {
    newest = "v5";
    await asksAgain();
    assert.ok(field() && sheet().includes(line));
    await press(() => [...document.querySelectorAll<HTMLElement>("[role=dialog] [role=button], [role=dialog] button")].find(each => each.getAttribute("aria-label")?.startsWith("Priya Nair")));
    assert.equal(sheet().includes(line), false);
    await type("Yes");
    await press(() => named("Send"));
    assert.deepEqual(sent, ["reply: Yes"]);
  });

  it("keeps the page and the text if that version does not open", async () => {
    await type("Why is Basic 38");
    newest = "v5";
    await asksAgain();
    cut = true;
    await press(() => named(way));
    await settle();
    assert.ok(sheet().includes("Couldn’t open that version") && sheet().includes(line), sheet());
    assert.equal(field()!.value, "Why is Basic 38");
    cut = false;
    await press(() => named(way));
    await comes();
    assert.deepEqual([field()!.value, canSend()], ["Why is Basic 38", true]);
  });

  describe("with pictures", () => {
    let coming: { scope: string; answer(problem?: Error): Promise<void> }[];
    const again = "Add its pictures again.", opened = () => asked.length;
    const all = (name: string) => [...document.querySelectorAll<HTMLElement>("[role=dialog] [aria-label]")].filter(each => each.getAttribute("aria-label") === name);
    beforeEach(async () => {
      coming = [];
      Object.assign(server, {
        choose: async () => ["one", "two"].map(name => Object.assign(new File(["abc"], `${name}.png`, { type: "image/png" }), { uri: `file:///${name}`, drop() {} }) as Picture),
        upload: ({ versionId }, { name }) => new Promise((done, fail) => coming.push({ scope: versionId, answer: async problem => {
          if (problem) fail(problem); else done({ image: { id: name, name, mimeType: "image/png", byteSize: 3, width: 4, height: 5 }, resized: false });
          await settle();
        } })),
      } satisfies Partial<CommentServer>);
      await type("See this");
      await press(() => named("Add pictures"));
      newest = "v5";
      await asksAgain();
    });

    it("waits for those on their way, and says that they do not come along, also of one that did not upload", async () => {
      const before = opened();
      assert.ok(sheet().includes(`${line} ${again}`), sheet());
      await press(() => named(way));
      assert.deepEqual([opened(), all("Picture, Loading…").length, sheet().includes("Wait until the pictures are uploaded.")], [before, 2, true]);
      await coming[0]!.answer();
      await coming[1]!.answer(new Error("No route"));
      await press(() => all("Remove picture")[0]);
      assert.deepEqual([all("Picture, Try again").length, sheet().includes(`${line} ${again}`)], [1, true], sheet());
      await press(() => named(way));
      await comes();
      assert.deepEqual([field()!.value, canSend(), all("Remove picture").length], ["See this", true, 0]);
    });

    it("keeps the text as a draft there, and says again that they are to be added", async () => {
      for (const each of coming) await each.answer();
      await press(() => named(way));
      await comes();
      assert.deepEqual([field()!.value, drafts.map(({ body, attachments }) => [body, attachments?.length])], ["", [["See this", 2]]]);
      await press(() => [...document.querySelectorAll<HTMLElement>("[role=dialog] [role=button], [role=dialog] button")].find(each => each.getAttribute("aria-label")?.startsWith("Draft")));
      await settle();
      assert.ok(sheet().includes(again), sheet());
      assert.equal(field()!.value, "See this");
      await press(() => named("Send"));
      assert.deepEqual([sent, drafts], [["v5: See this"], []]);
    });
  });
});
