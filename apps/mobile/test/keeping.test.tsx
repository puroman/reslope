import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Copy } from "../src/copies.ts";
import { DataProvider, type Artifact, type Data } from "../src/data.ts";
import { kept, library, sampleData, team } from "../src/samples/data.ts";
import { FolderPage } from "../src/screens/folder.tsx";
import { Library } from "../src/screens/library.tsx";

type Done = Awaited<ReturnType<Data["copies"]["keep"]>>;
const settled = () => new Promise(done => setTimeout(done, 5));
const heard = new Set<() => void>();
let root: Root, have: Copy[], turn: number, did: string[], fails: boolean, size: number | undefined, answer: (done: Done) => void, world: Partial<Data>;
const tell = () => { turn++; for (const each of heard) each(); };
const copies: Data["copies"] = { ...sampleData.copies,
  subscribe: listener => { heard.add(listener); return () => { heard.delete(listener); }; }, turn: () => turn, all: async () => have, making: () => size,
  keep: (_, what, version) => { did.push(`keep ${what.slug} ${version} ${what.number}`); return new Promise(done => { answer = is => { if (is.ok) have = [...have, { ...kept("team")[0]!, ...what, version: version! }]; done(is); tell(); }; }); },
  stop: (_, slug) => { did.push(`stop ${slug}`); },
  remove(copy) { if (fails) throw new Error("The phone cannot do it"); did.push(`remove ${copy.slug}`); have = have.filter(each => each !== copy); tell(); },
};
const { items } = library("team"), report = [...library("team").pinned, ...items].find(({ slug }) => slug === "q3-revenue-review")!;
const draw = (page: ReactElement) => act(async () => {
  root.render(<DataProvider value={{ ...sampleData, copies, accounts: { libraries: [team], current: team }, allowsHttp: false, setAllowsHttp() {}, openLibrary() {}, ...world }}>{page}</DataProvider>);
  await settled();
});
const show = (...artifacts: Partial<Artifact>[]) => {
  world.readArtifacts = async () => ({ ok: true, more: false, pinned: [], items: artifacts.map(each => ({ ...report, pinned: false, ...each })) });
  return draw(<Library library={team} onAddServer={() => {}} onAccount={() => {}} onSettings={() => {}} onNotifications={() => {}} onTemplate={() => {}} onFolder={() => {}} onOffline={() => { did.push("offline"); }} onCopy={() => {}} />);
};
const text = () => document.body.textContent!, card = () => Object.entries(cardActions).find(([name]) => name.startsWith(report.title))!;
const choose = (item: string) => act(async () => { card()[1].choose(item); await settled(); });
const says = (done: Done) => act(async () => { answer(done); await settled(); });
const press = (name: string) => act(async () => { [...document.querySelectorAll<HTMLElement>("button, [role=button]")].findLast(each => each.textContent === name)!.click(); await settled(); });

beforeEach(() => {
  [have, turn, did, fails, size, world] = [[], 0, [], false, undefined, {}];
  root = createRoot(document.body.appendChild(document.createElement("main")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("keeps an artifact from its card, which then has a mark and says so to a screen reader", async () => {
  await show({});
  assert.deepEqual([card()[1].names, document.querySelector("[data-icon='arrow.down.circle.fill']")], [["Pin", "Keep offline", "Share"], null]);
  await choose("Keep offline");
  await says({ ok: true });
  assert.deepEqual(did, ["keep q3-revenue-review v4 4"]);
  assert.match(text(), /Kept offline/);
  assert.match(card()[0], /, Available offline$/);
  assert.deepEqual(card()[1].names, ["Pin", "Remove offline copy", "Share"]);
  assert.ok(document.querySelector("[data-icon='arrow.down.circle.fill']"));
});

it("offers no copy of an artifact that a passcode has opened, but takes away one that is there", async () => {
  world.isUnlocked = (library, slug) => library.id === team.id && slug === report.slug;
  await show({});
  assert.deepEqual(card()[1].names, ["Pin", "Share"]);
  have = [{ ...kept("team")[0]!, slug: report.slug }];
  await act(async () => { tell(); await settled(); });
  assert.deepEqual(card()[1].names, ["Pin", "Remove offline copy", "Share"]);
});

it("keeps the version that a tap on the card opens", async () => {
  await show({ official: true, page: "/s/q3-revenue-review?version=v3" });
  await choose("Keep offline");
  assert.deepEqual(did, ["keep q3-revenue-review v3 3"]);
  await says({ ok: true });
});

it("removes the copy, and Undo brings the same version back", async () => {
  have = [{ ...kept("team")[0]!, version: "v2", number: 2 }];
  await show({});
  await choose("Remove offline copy");
  assert.match(text(), /Copy removed/);
  assert.doesNotMatch(card()[0], /Available offline/);
  await press("Undo");
  await says({ ok: true });
  assert.deepEqual(did, ["remove q3-revenue-review", "keep q3-revenue-review v2 2"]);
  fails = true;
  await choose("Remove offline copy");
  assert.match(text(), /Couldn’t remove the copy/);
});

it("says how far a copy is only if that takes a while, stops it, and does not begin it twice", async () => {
  await show({});
  await choose("Keep offline");
  await choose("Keep offline");
  assert.deepEqual([did.length, /Keeping offline/.test(text())], [1, false]);
  size = 2_340_000;
  await act(async () => { tell(); await new Promise(done => setTimeout(done, 520)); });
  assert.match(text(), /Keeping offline… 2.2 MB/);
  await press("Cancel");
  assert.equal(did.at(-1), "stop q3-revenue-review");
  size = undefined;
  await says({ ok: false, reason: "stopped" });
  assert.doesNotMatch(text(), /Keeping|Kept|Couldn’t/);
});

it("leads to the copies if there is no room, and says so if it did not work", async () => {
  await show({});
  await choose("Keep offline");
  await says({ ok: false, reason: "room" });
  assert.match(text(), /No room for this copy/);
  await press("Show copies");
  assert.deepEqual([did.at(-1), /No room/.test(text())], ["offline", false]);
  await choose("Keep offline");
  await says({ ok: false, reason: "problem" });
  assert.match(text(), /Couldn’t keep this offline/);
});

it("offers it for a document too, and in a folder", async () => {
  await show({ kind: "document" });
  assert.deepEqual(card()[1].names, ["Pin", "Keep offline", "Share"]);
  world.readArtifacts = async () => ({ ok: true, more: false, pinned: [], items: [{ ...report, pinned: false }] });
  await draw(<FolderPage library={team} folder={{ id: "f", name: "Finance" }} onBack={() => {}} onOffline={() => {}} />);
  await choose("Keep offline");
  await says({ ok: true });
  assert.match(text(), /Kept offline/);
  assert.match(card()[0], /, Available offline$/);
});
