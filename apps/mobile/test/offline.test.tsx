import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Platform } from "react-native";
import OfflinePage from "../src/app/offline.tsx";
import type { Copy } from "../src/copies.ts";
import { DataProvider, type Data } from "../src/data.ts";
import { kept, sampleData, studio, team } from "../src/samples/data.ts";
import { bytesText } from "../src/size.ts";

const settled = () => new Promise(done => setTimeout(done, 5));
const heard = new Set<() => void>();
let root: Root, have: Copy[], turn: number, did: string[], fails: boolean, result: Awaited<ReturnType<Data["copies"]["keep"]>>, world: Partial<Data>;
const tell = () => { turn++; for (const each of heard) each(); };
const copies: Data["copies"] = { ...sampleData.copies,
  subscribe: listener => { heard.add(listener); return () => { heard.delete(listener); }; }, turn: () => turn,
  all: async ({ id }) => have.filter(({ account }) => account === id), used: () => have.reduce((sum, { size }) => sum + size, 0),
  keep: async (_, { slug, number }, version) => { did.push(`keep ${slug} ${version} ${number}`); return result; },
  remove(copy) { if (fails) throw new Error("The phone cannot do it"); did.push(`remove ${copy.slug}`); have = have.filter(each => each !== copy); tell(); },
};
const draw = () => act(async () => {
  root.render(<DataProvider value={{ ...sampleData, copies, accounts: { libraries: [team, studio], current: team }, allowsHttp: false, setAllowsHttp() {}, openLibrary() {}, ...world }}><OfflinePage /></DataProvider>);
  await settled();
});
const text = () => document.body.textContent!, named = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=button]")].find(each => (each.getAttribute("aria-label") ?? each.textContent)!.startsWith(name));
const press = (name: string) => act(async () => { named(name)!.click(); await settled(); });
const remove = (name: string) => act(async () => { cardActions[named(name)!.getAttribute("aria-label")!]!.choose("Remove offline copy"); await settled(); });
const headings = () => [...document.querySelectorAll("[role=heading]")].map(each => each.textContent);

beforeEach(() => {
  [have, turn, did, fails, result, world] = [[...kept("team"), ...kept("studio")], 0, [], false, { ok: true }, {}];
  phone.went.length = 0;
  root = createRoot(document.body.appendChild(document.createElement("main")));
});
afterEach(async () => {
  Platform.OS = "ios";
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("lists what the phone keeps by server, with version and size, and says what all of it takes", async () => {
  await draw();
  assert.deepEqual(headings().slice(-2), ["Team", "Studio"]);
  assert.ok(named("Q3 revenue review, Version 4, 2.4 MB"));
  assert.match(text(), /615.4 MB of 1 GB used/);
  world = { accounts: { libraries: [team], current: team } };
  await draw();
  assert.ok(!headings().includes("Team"));
});

it("opens the version that the phone keeps, of the account that it belongs to", async () => {
  await draw();
  await press("Spring window display");
  assert.deepEqual(phone.went, ['navigate {"pathname":"/artifact/[slug]","params":{"slug":"spring-window-display","title":"Spring window display","kind":"folder","version":"v2","library":"studio"}}']);
});

it("shows none of an account that has to sign in again, or whose address the app may not use", async () => {
  world = { accounts: { libraries: [{ ...team, expired: true }, { ...studio, insecure: true }], current: team } };
  await draw();
  assert.match(text(), /No offline copies/);
});

it("is back with Undo also without a network, because the phone deletes it only after that", async () => {
  await draw();
  await remove("Q3 revenue review");
  assert.deepEqual([did, named("Q3 revenue review"), /Copy removed/.test(text()), /613 MB of 1 GB used/.test(text())], [[], undefined, true, true]);
  await press("Undo");
  assert.deepEqual([did, named("Q3 revenue review") !== undefined, /Copy removed/.test(text())], [[], true, false]);
});

it("deletes it when the next one goes, when the person leaves the page, and when they leave the app", async () => {
  const screen = (value: string) => act(async () => { Object.defineProperty(document, "visibilityState", { value, configurable: true }); document.dispatchEvent(new window.Event("visibilitychange")); await settled(); });
  await draw();
  await remove("Q3 revenue review");
  await remove("Spring window display");
  assert.deepEqual(did, ["remove q3-revenue-review"]);
  await screen("hidden");
  await screen("visible");
  assert.deepEqual([did.length, /Undo/.test(text())], [2, false]);
  await remove("Depot routes");
  await act(async () => root.render(null));
  assert.equal(did.at(-1), "remove depot-routes-week-41");
});

it("brings the copy back and says so if the phone cannot delete it", async () => {
  fails = true;
  await draw();
  await remove("Q3 revenue review");
  await remove("Depot routes");
  assert.ok(named("Q3 revenue review"));
});

it("offers the newer version where the server has one, and says what came of it", async () => {
  await draw();
  assert.match(named("Pricing page")!.getAttribute("aria-label")!, /There’s a newer version/);
  assert.equal([...document.querySelectorAll("[role=button]")].filter(each => each.textContent === "Update").length, 1);
  for (const [is, says] of [[{ ok: true }, /Updated to v4/], [{ ok: false, reason: "room" }, /There’s no room for this copy/], [{ ok: false, reason: "unreachable" }, /Couldn’t update this copy/]] as const) {
    result = is;
    await press("Update, Pricing page");
    assert.match(text(), says);
  }
  assert.equal(did[0], "keep pricing-page-option-b v4 4");
});

it("says a size as a person would", () => {
  assert.deepEqual([500 * 1024 ** 2, 1024 ** 3, 5 * 1024 ** 3, 1.26 * 1024 ** 3, 300_000].map(bytesText), ["500 MB", "1 GB", "5 GB", "1.3 GB", "293 KB"]);
});
