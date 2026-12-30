import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { UploadProblem, type QuotaDetails } from "@reslope/ui/upload/core/problem";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Platform } from "react-native";
import { DataProvider, type Data, type Library } from "../src/data.ts";
import { sampleData, studio, team } from "../src/samples/data.ts";
import type { Choices, Outcome } from "../src/publishing.ts";
import { NewArtifact } from "../src/screens/new-artifact.tsx";
import type { Share } from "../src/shares.ts";

let root: Root, sent: ({ library: Library; signal?: AbortSignal; events: Parameters<Data["publish"]>[3] } & Choices)[], opened: unknown[], cancelled: number, world: Partial<Data>, file: { name: string; size: number }, outcome: Outcome | Promise<Outcome>;
const publish: Data["publish"] = async (library, _share, choices, events, signal) => { sent.push({ library, ...choices, events, signal }); return outcome; };
const draw = () => act(async () => root.render(
  <DataProvider value={{ ...sampleData, allowsHttp: false, setAllowsHttp() {}, openLibrary() {}, publish, ...world }}><NewArtifact file={file as Share} onCancel={() => { cancelled++; }} onPublished={({ library, slug, title }) => opened.push([library.id, slug, title])} /></DataProvider>));
const text = () => document.body.textContent!, field = () => document.querySelector("input")!;
const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=button]")].find(each => (each.getAttribute("aria-label") ?? each.textContent)!.startsWith(name));
const press = (name: string) => act(async () => button(name)!.click());
/** Also after a try that did not work. */
const send = () => press(button("Publish") ? "Publish" : "Try again");
const type = (value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(field(), value);
  field().dispatchEvent(new window.Event("input", { bubbles: true }));
});
const options = (row: string) => [...[...document.querySelectorAll("fieldset, nav")].find(each => each.textContent!.startsWith(row))!.querySelectorAll("[role=menuitemradio]")];
const names = (row: string) => options(row).map(each => each.textContent), chosen = (row: string) => options(row).find(each => each.getAttribute("aria-checked") === "true")?.textContent;
const choose = (row: string, name: string) => act(async () => (options(row).find(each => each.textContent === name) as HTMLElement).click());
const both = { accounts: { libraries: [team, studio], current: team } };

beforeEach(() => {
  Platform.OS = "ios";
  [sent, opened, cancelled, world, file, outcome] = [[], [], 0, {}, { name: "Vendor agreement.pdf", size: 1.6 * 1024 ** 2 }, { kind: "unreachable" }];
  root = createRoot(document.body.appendChild(document.createElement("main")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("is private and in no folder until the person chooses otherwise, and offers neither the public list nor a passcode", async () => {
  await draw();
  assert.deepEqual([field().value, field().getAttribute("aria-label")], ["Vendor agreement", "Title"]);
  assert.match(text(), /PDF · 1.6 MB.*Publishing to Team as alex@example.test/);
  assert.deepEqual(names("Who can open it"), ["Private", "Members of this workspace", "Signed-in users", "Anyone with the link"]);
  assert.deepEqual([chosen("Collection"), chosen("Who can open it")], ["No collection", "Private"]);
  await send();
  await type("  Agreement 2027 ");
  await choose("Collection", "Legal");
  await choose("Who can open it", "Anyone with the link");
  await send();
  assert.deepEqual(sent.map(({ library, title, folder, audience }) => [library.id, title, folder?.id, audience]), [["team", "Vendor agreement", undefined, "private"], ["team", "Agreement 2027", "legal", "anyone"]]);
  await press("Cancel");
  assert.equal(cancelled, 1);
});

it("takes the file's name for an empty title, without its ending and no longer than a title may be", async () => {
  for (const [name, title, kind] of [["site.tar.gz", "site", "TAR.GZ · 12 B"], [".html", ".html", "12 B"], [`${"a".repeat(150)}.html`, "a".repeat(120), "HTML · 12 B"]] as const) {
    file = { name, size: 12 };
    await act(async () => root.render(null));
    await draw();
    assert.deepEqual([field().value, text().includes(kind)], [title, true], name);
    await type(" ");
    await send();
    assert.equal(sent.at(-1)!.title, title);
  }
});

it("starts again with no folder and private on another server, and also on the way back", async () => {
  world = both;
  await draw();
  assert.doesNotMatch(text(), /Publishing to/);
  await choose("Collection", "Legal");
  await choose("Who can open it", "Signed-in users");
  await choose("Team", "Team");
  assert.deepEqual([chosen("Collection"), chosen("Who can open it")], ["Legal", "Signed-in users"]);
  for (const [from, to] of [["Team", "Studio"], ["Studio", "Team"]] as const) {
    await choose(from, to);
    assert.deepEqual([chosen("Collection"), chosen("Who can open it")], ["No collection", "Private"]);
    await choose("Who can open it", "Anyone with the link");
  }
});

describe("when a sign-in has ended", () => {
  const ended = { ...team, expired: true };
  it("never takes another server by itself", async () => {
    world = both;
    await draw();
    await choose("Who can open it", "Anyone with the link");
    world = { accounts: { libraries: [ended, studio], current: ended } };
    await draw();
    assert.match(text(), /Choose a server/);
    await send();
    assert.equal(sent.length, 0);
    await choose("Choose a server", "Studio");
    await send();
    assert.deepEqual(sent.map(({ library, audience }) => [library.id, audience]), [["studio", "private"]]);
  });

  it("starts with one that works, and says so if there is none", async () => {
    world = { accounts: { libraries: [ended, { ...studio, insecure: true }], current: ended } };
    await draw();
    assert.match(text(), /Sign in again/);
    await send();
    world = { accounts: { libraries: [ended, studio], current: ended } };
    await act(async () => root.render(null));
    await draw();
    await send();
    assert.deepEqual(sent.map(each => each.library.id), ["studio"]);
  });
});

it("asks for the folders again if they do not come, and drops those of the server before", async () => {
  type Folders = Awaited<ReturnType<Data["readFolders"]>>;
  const answers: Record<string, (answer: Folders) => void> = {}, folders = (name: string): Folders => ({ ok: true, more: false, pinned: [], items: [{ id: name, name, count: 1 }] });
  world = { ...both, readFolders: ({ id }) => new Promise(done => { answers[id] = done; }) };
  await draw();
  assert.match(text(), /CollectionNo collection/);
  await act(async () => answers.team!({ ok: false, reason: "offline" }));
  await press("Collection");
  const late = answers.team!;
  await choose("Team", "Studio");
  await act(async () => answers.studio!(folders("Posters")));
  await act(async () => late(folders("Legal")));
  assert.deepEqual(names("Collection"), ["No collection", "Posters"]);
  await choose("Studio", "Team");
  assert.match(text(), /CollectionNo collection/);
  assert.doesNotMatch(text(), /Posters/);
});

it("leaves an iPhone's form where it is when Publish in the header is tapped, and also while it says how far it is", async () => {
  const guarded = (name: string) => Boolean(button(name)!.closest("[data-testid=guard]"));
  outcome = new Promise(() => {});
  await draw();
  assert.deepEqual([guarded("Publish"), field().closest("[data-testid=guard]")], [true, null]);
  await send();
  await act(async () => sent[0]!.events!.progress!(1, 2));
  assert.equal(guarded("Publishing… 50%"), true);
});

it("has Publish below the page on Android, and only there", async () => {
  Platform.OS = "android";
  await draw();
  assert.equal([...document.querySelectorAll("[role=button]")].filter(each => each.textContent === "Publish").length, 1);
  await send();
  assert.equal(sent.length, 1);
});

const problem = (kind: UploadProblem["kind"], message = "", quota?: QuotaDetails): Outcome => ({ kind: "stopped", problem: new UploadProblem(kind, message, quota) });
const alert = () => document.querySelector("[role=alert]")?.textContent;
/** What a person can still change. */
const open = () => [!field().readOnly && !field().disabled ? "title" : "", ...[...document.querySelectorAll("fieldset, nav")].filter(each => each.querySelector("[role=menuitemradio]")).map(each => /Collection|Who can|Team|Studio/.exec(each.textContent!)![0])].filter(Boolean);

it("says how far it is, holds everything still meanwhile, and stops when the person leaves", async () => {
  let done!: (outcome: Outcome) => void;
  outcome = new Promise(resolve => { done = resolve; });
  world = both;
  await draw();
  await choose("Collection", "Legal");
  await send();
  assert.deepEqual([open(), button("Publishing…")!.getAttribute("aria-busy"), alert()], [[], "true", undefined]);
  assert.match(text(), /CollectionLegal/);
  await press("Publishing…");
  assert.equal(sent.length, 1);
  await act(async () => sent[0]!.events!.progress!(62.9, 100));
  assert.match(text(), /62%/);
  assert.ok(button("Publishing… 62%"));
  await act(async () => sent[0]!.events!.progress!(100, 100));
  assert.doesNotMatch(text(), /%/);
  await act(async () => sent[0]!.events!.processing!({ status: "queued" } as never));
  assert.ok(button("Publishing…"));
  await press("Cancel");
  assert.deepEqual([cancelled, sent[0]!.signal!.aborted], [1, false]);
  await act(async () => root.render(null));
  assert.equal(sent[0]!.signal!.aborted, true);
  await act(async () => done({ kind: "published", slug: "late" }));
  assert.deepEqual(opened, []);
});

it("opens the artifact once it is there", async () => {
  outcome = { kind: "published", slug: "agreement" };
  await draw();
  await type("Agreement");
  await send();
  assert.deepEqual(opened, [["team", "agreement", "Agreement"]]);
});

it("says why nothing was published, and lets the person change everything", async () => {
  for (const [came, words] of [
    [{ kind: "unreachable" }, "The connection was lost. Nothing was published."],
    [{ kind: "too-old" }, "This server runs an older Reslope. To publish from the phone it has to be on version 0.4.0 or newer. Until then, publish in your browser."],
    [problem("refused", "The archive has a password"), "The archive has a password"],
    [problem("quota", "", { kind: "sites", limit: 10, used: 10, requested: 1 }), "You have 10 of 10 artifacts. Delete one first."],
    [problem("quota", "", { kind: "bytes", limit: 10 * 1024 ** 2, used: 9 * 1024 ** 2, requested: 2 * 1024 ** 2 }), "You use 9 MB of 10 MB, and this upload needs 2 MB more. Delete an artifact or upload smaller files."],
  ] as [Outcome, string][]) {
    outcome = came;
    announced.length = 0;
    await act(async () => root.render(null));
    await draw();
    await send();
    assert.deepEqual([alert(), announced, open(), button("Try again")?.getAttribute("aria-busy")], [words, [words], ["title", "Collection", "Who can"], "false"]);
  }
  // It was the other server's.
  world = both;
  await draw();
  await choose("Team", "Studio");
  assert.deepEqual([alert(), Boolean(button("Publish"))], [undefined, true]);
});

it("holds the choices still while nobody knows whether it arrived, and never says that nothing was published", async () => {
  const unclear = "It is not clear whether the upload arrived. Try again to check.";
  outcome = problem("unknown", unclear);
  await draw();
  await choose("Who can open it", "Anyone with the link");
  await send();
  assert.deepEqual([alert(), open()], [unclear, []]);
  outcome = { kind: "unreachable" };
  await send();
  assert.deepEqual([alert(), open()], [unclear, []]);
  outcome = { kind: "published", slug: "agreement" };
  await send();
  assert.deepEqual([opened.length, sent.map(({ title, audience }) => [title, audience])], [1, Array(3).fill(["Vendor agreement", "anyone"])]);
  outcome = problem("refused", "No");
  await act(async () => root.render(null));
  await draw();
  await send();
  assert.equal(open().length, 3);
});

it("sends nothing again when only the folder or the access is missing", async () => {
  const arranged: unknown[] = [];
  let missing: "folder" | "access" | undefined = "access";
  world = { ...both, arrange: async (library, slug, { folder, audience }) => { arranged.push([library.id, slug, folder?.id, audience]); return missing; } };
  outcome = { kind: "published", slug: "agreement", missing: "folder" };
  await draw();
  await choose("Collection", "Legal");
  await choose("Who can open it", "Anyone with the link");
  await send();
  assert.deepEqual([alert(), open()], ["Published, but it isn’t in the collection yet, and only you can open it. Tap “Try again” to do only the rest.", ["Collection", "Who can"]]);
  // The server may not allow everyone, and the person can choose fewer.
  await choose("Who can open it", "Signed-in users");
  await send();
  assert.equal(alert(), "Published, but the access wasn’t changed, and only you can open it. Tap “Try again” to repeat only this step.");
  missing = undefined;
  await send();
  assert.deepEqual([sent.length, arranged, opened], [1, Array(2).fill(["team", "agreement", "legal", "login"]), [["team", "agreement", "Vendor agreement"]]]);
});

it("does not say that only the person can open it while that is not clear, and lets them change nothing until then", async () => {
  const says = "Published, but it isn’t clear whether the access was changed. Tap “Try again” to check.", answers = ["folder", "access"] as const;
  let tries = 0;
  world = { ...both, arrange: async () => answers[tries++] };
  outcome = { kind: "published", slug: "agreement", missing: "unclear" };
  await draw();
  await choose("Collection", "Legal");
  await choose("Who can open it", "Anyone with the link");
  await send();
  assert.deepEqual([alert(), open()], [says, []]);
  // The step before it fails now, and says nothing about the access.
  await send();
  assert.deepEqual([alert(), open()], [says, []]);
  await send();
  assert.match(alert()!, /only you can open it/);
  assert.equal(open().length, 2);
});

it("says that the address is not encrypted if that is why no server is left", async () => {
  const plain = { ...team, insecure: true };
  world = { accounts: { libraries: [plain], current: plain } };
  await draw();
  assert.match(text(), /Team’s address isn’t encrypted. You can allow that in Reslope’s settings./);
  assert.doesNotMatch(text(), /expired/);
  world = { ...world, allowsHttp: true };
  await act(async () => root.render(null));
  await draw();
  assert.match(text(), /Publishing to Team/);
});
