import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Platform } from "react-native";
import { DataProvider, type Data } from "../src/data.ts";
import { sampleData, studio, team } from "../src/samples/data.ts";
import { NewArtifact, type NewFile, type Publication } from "../src/screens/new-artifact.tsx";

let root: Root, published: Publication[], cancelled: number, world: Partial<Data>, file: NewFile;
const draw = () => act(async () => root.render(
  <DataProvider value={{ ...sampleData, allowsHttp: false, setAllowsHttp() {}, openLibrary() {}, ...world }}><NewArtifact file={file} onCancel={() => { cancelled++; }} onPublish={publication => published.push(publication)} /></DataProvider>));
const text = () => document.body.textContent!, field = () => document.querySelector("input")!;
const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=button]")].find(each => (each.getAttribute("aria-label") ?? each.textContent)!.startsWith(name));
const press = (name: string) => act(async () => button(name)!.click());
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
  [published, cancelled, world, file] = [[], 0, {}, { name: "Vendor agreement.pdf", size: 1.6 * 1024 ** 2 }];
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
  assert.deepEqual([chosen("Folder"), chosen("Who can open it")], ["No folder", "Private"]);
  await press("Publish");
  await type("  Agreement 2027 ");
  await choose("Folder", "Legal");
  await choose("Who can open it", "Anyone with the link");
  await press("Publish");
  assert.deepEqual(published.map(({ library, title, folder, audience }) => [library.id, title, folder?.id, audience]), [["team", "Vendor agreement", undefined, "private"], ["team", "Agreement 2027", "legal", "anyone"]]);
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
    await press("Publish");
    assert.equal(published.at(-1)!.title, title);
  }
});

it("starts again with no folder and private on another server, and also on the way back", async () => {
  world = both;
  await draw();
  assert.doesNotMatch(text(), /Publishing to/);
  await choose("Folder", "Legal");
  await choose("Who can open it", "Signed-in users");
  await choose("Team", "Team");
  assert.deepEqual([chosen("Folder"), chosen("Who can open it")], ["Legal", "Signed-in users"]);
  for (const [from, to] of [["Team", "Studio"], ["Studio", "Team"]] as const) {
    await choose(from, to);
    assert.deepEqual([chosen("Folder"), chosen("Who can open it")], ["No folder", "Private"]);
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
    await press("Publish");
    assert.equal(published.length, 0);
    await choose("Choose a server", "Studio");
    await press("Publish");
    assert.deepEqual(published.map(({ library, audience }) => [library.id, audience]), [["studio", "private"]]);
  });

  it("starts with one that works, and says so if there is none", async () => {
    world = { accounts: { libraries: [ended, { ...studio, insecure: true }], current: ended } };
    await draw();
    assert.match(text(), /Sign in again/);
    await press("Publish");
    world = { accounts: { libraries: [ended, studio], current: ended } };
    await act(async () => root.render(null));
    await draw();
    await press("Publish");
    assert.deepEqual(published.map(each => each.library.id), ["studio"]);
  });
});

it("asks for the folders again if they do not come, and drops those of the server before", async () => {
  type Folders = Awaited<ReturnType<Data["readFolders"]>>;
  const answers: Record<string, (answer: Folders) => void> = {}, folders = (name: string): Folders => ({ ok: true, more: false, pinned: [], items: [{ id: name, name, count: 1 }] });
  world = { ...both, readFolders: ({ id }) => new Promise(done => { answers[id] = done; }) };
  await draw();
  assert.match(text(), /FolderNo folder/);
  await act(async () => answers.team!({ ok: false, reason: "offline" }));
  await press("Folder");
  const late = answers.team!;
  await choose("Team", "Studio");
  await act(async () => answers.studio!(folders("Posters")));
  await act(async () => late(folders("Legal")));
  assert.deepEqual(names("Folder"), ["No folder", "Posters"]);
  await choose("Studio", "Team");
  assert.match(text(), /FolderNo folder/);
  assert.doesNotMatch(text(), /Posters/);
});

it("has Publish below the page on Android, and only there", async () => {
  Platform.OS = "android";
  await draw();
  assert.equal([...document.querySelectorAll("[role=button]")].filter(each => each.textContent === "Publish").length, 1);
  await press("Publish");
  assert.equal(published.length, 1);
});
