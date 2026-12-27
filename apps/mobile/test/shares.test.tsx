import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppState, Platform } from "react-native";
import { dropShares, fileName, listenForShares, takeShare, useReceived, whileSending, WHOLE_LIMIT, type Share } from "../src/shares.ts";

const html = "<h1>Lunch</h1>";
const system = Platform.OS;
let asked: string[];
afterEach(() => { Platform.OS = system; phone.native = {}; phone.space = undefined; });
beforeEach(() => {
  phone.files.clear();
  asked = [];
});
const kept = () => [...phone.files.keys()].filter(name => name.startsWith("cache/shares/"));

/** The other app and the module between it and us. */
function android(said: object | null, content: string | (() => Promise<number>) = html) {
  Platform.OS = "android";
  phone.native.SharedFile = {
    async take() { const now = said; said = null; return now; },
    copy(to: string, limit: number) {
      asked.push(`copy ${limit}`);
      if (typeof content !== "string") return content();
      phone.files.set(to.replace("file:///", ""), content);
      return Promise.resolve(content.length);
    },
    stop() { asked.push("stop"); },
  };
}
const lunch = { several: false, readable: true, name: "Lunch.html", type: "text/html", size: html.length };

/** The folder that an iPhone's extension shares with the app. */
function iphone(...names: string[]) {
  Platform.OS = "ios";
  let waiting = names.map(name => ({ value: name && `file:///group/1/${encodeURIComponent(name)}`, mimeType: name && "text/html" }));
  for (const { value } of waiting) if (value) phone.files.set(value.replace("file:///", ""), html);
  phone.native.ExpoSharing = { getSharedPayloads: () => waiting, clearSharedPayloads() { asked.push("clear"); waiting = []; } };
}

it("gives a file a plain name whose ending says what it is", () => {
  for (const [said, type, name] of [
    ["Lunch menu.html", "", "Lunch menu.html"], ["Lunch.HTM", "text/plain", "Lunch.HTM"], ["a.tar.gz", "", "a.tar.gz"], ["a.TGZ", "", "a.TGZ"], ["slides.pptx", "application/octet-stream", "slides.pptx"],
    ["../../secrets/a.pdf", "", "a.pdf"], ["C:\\Users\\ada\\a.pdf", "", "a.pdf"], ["Lunch\u202Efdp.html\n", "", "Lunch fdp.html"], ["a\u0000b.zip", "", "a b.zip"],
    ["Lunch", "text/html; charset=utf-8", "Lunch.html"], ["Lunch v1.2", "APPLICATION/PDF", "Lunch v1.2.pdf"], ["page.xhtml", "application/xhtml+xml", "page.xhtml.html"],
    ["", "application/zip", "Untitled.zip"], ["Site", "application/rar", "Site.rar"], ["Site", "application/x-gtar-compressed", "Site.tgz"], [".pdf", "", "Untitled.pdf"], ["\u3164.pdf", "", "Untitled.pdf"],
    ["photo.png", "image/png", undefined], ["Lunch.txt", "text/plain", undefined], ["Lunch", "application/octet-stream", undefined], ["notes.gz", "application/gzip", undefined], ["pdf", "", undefined],
  ] as const) assert.deepEqual([said, fileName(said, type)], [said, name]);
  const long = fileName("x".repeat(5000) + ".tar.gz", "")!;
  assert.deepEqual([long.length, long.slice(-8)], [200, "x.tar.gz"]);
});

it("takes a file from another app in, once", async () => {
  for (const [start, end] of [[() => android(lunch), "stop"], [() => iphone("Lunch.html"), "clear"]] as const) {
    phone.files.clear();
    start();
    const { name, size, file } = await takeShare() as Share;
    assert.deepEqual([name, size], ["Lunch.html", html.length]);
    // Nothing the other app says is part of the place.
    assert.match(file.uri, /^file:\/\/\/cache\/shares\/[\w-]{36}\/file$/);
    assert.deepEqual([...phone.files], [[file.uri.slice(8), html]]);
    assert.ok(asked.includes(end));
    assert.equal(await takeShare(), undefined);
    assert.equal(kept().length, 1);
    dropShares();
    assert.deepEqual(kept(), []);
  }
});

it("takes a file whose size the other app does not know", async () => {
  for (const size of [null, 0, -1]) {
    android({ ...lunch, size });
    assert.deepEqual([size, (await takeShare() as Share).size], [size, html.length]);
  }
});

it("keeps nothing of what it refuses, and says why", async () => {
  const MB = 1024 * 1024, writes = (bytes: number) => async () => { phone.files.set("cache/shares/1/file", "x"); return bytes; };
  for (const [said, content, reason, space] of [
    [{ ...lunch, several: true }, html, "several"], [{ several: false }, html, "unreadable"], [{ ...lunch, readable: false }, html, "unreadable"],
    [{ ...lunch, name: "a.png", type: "image/png" }, html, "kind"], [{ ...lunch, size: WHOLE_LIMIT + 1 }, html, "large"], [{ ...lunch, size: null }, writes(WHOLE_LIMIT + 1), "large"],
    [{ ...lunch, size: 5 * MB }, html, "room", 104 * MB], [{ ...lunch, size: null }, writes(5 * MB), "room", 104 * MB],
    [lunch, html.slice(1), "unreadable"], [{ ...lunch, size: null }, "", "unreadable"], [lunch, async () => { phone.files.set("cache/shares/1/file", "x"); throw new Error("The other app ended"); }, "unreadable"],
  ] as const) {
    phone.space = space;
    android(said, content);
    assert.deepEqual([said, await takeShare(), kept()], [said, reason, []]);
  }
  for (const [names, reason] of [[["a.html", "b.html"], "several"], [[""], "unreadable"]] as const) {
    iphone(...names);
    asked = [];
    assert.deepEqual([await takeShare(), asked, kept()], [reason, ["clear"], []]);
  }
});

it("asks for no more than fits, and lets an archive be larger than a page", async () => {
  const limit = async (more: object) => { android({ ...lunch, size: null, ...more }); asked = []; await takeShare(); return Number(asked.at(-1)!.split(" ")[1]) / 1024 / 1024; };
  assert.equal(await limit({}), 50);
  assert.equal(await limit({ name: "a.zip" }), 1024);
  phone.space = 130 * 1024 * 1024;
  assert.equal(await limit({ name: "a.zip" }), 30);
});

it("forgets a file that is still on its way when it is dropped", async () => {
  let arrive!: (bytes: number) => void;
  android(lunch, () => new Promise(done => { arrive = done; }));
  const got = takeShare();
  await new Promise(done => setTimeout(done));
  dropShares();
  arrive(html.length);
  assert.equal(await got, undefined);
  assert.equal(asked.at(-1), "stop");
});

describe("the file that the person has to deal with", () => {
  const { addEventListener } = AppState, settle = () => act(() => new Promise(done => setTimeout(done)));
  let told!: (state: string) => void, removed: number, now: ReturnType<typeof useReceived>, root: Root;
  const front = () => { told("background"); told("active"); return settle(); }, name = () => typeof now === "object" ? now.name : now;
  function See() { now = useReceived(); return null; }
  beforeEach(async () => {
    removed = 0;
    AppState.addEventListener = ((_: string, listener: typeof told) => { told = listener; return { remove: () => { removed++; } }; }) as never;
    root = createRoot(document.createElement("div"));
    await act(async () => root.render(<See />));
  });
  afterEach(async () => {
    AppState.addEventListener = addEventListener;
    await act(async () => { dropShares(); root.unmount(); });
  });

  it("is the one that opened the app, and then each later one", async () => {
    phone.files.set("cache/shares/before/file", "left behind");
    iphone();
    listenForShares()();
    assert.deepEqual([kept(), removed], [[], 1]);
    iphone("Lunch.html");
    listenForShares();
    await settle();
    assert.deepEqual([name(), kept().length], ["Lunch.html", 1]);
    await front();
    assert.deepEqual([name(), kept().length], ["Lunch.html", 1]);
    const lunch = now;
    iphone("Dinner.html");
    told("background");
    await settle();
    assert.equal(name(), "Lunch.html");
    await front();
    assert.deepEqual([name(), kept().length], ["Dinner.html", 1]);
    // The screen of the first one closes only now.
    await act(async () => dropShares(lunch));
    assert.deepEqual([name(), kept().length], ["Dinner.html", 1]);
    iphone("a.html", "b.html");
    await front();
    assert.deepEqual([name(), kept()], ["several", []]);
    await act(async () => dropShares(now));
    assert.equal(now, undefined);
  });

  it("stays while it is being sent, and the next one comes after that", async () => {
    iphone("Lunch.html");
    listenForShares();
    await settle();
    for (const fails of [false, true]) {
      let done!: () => void;
      const sent = whileSending(() => new Promise<void>((resolve, reject) => { done = fails ? () => reject(new Error("Lost")) : resolve; })), before = kept(), was = name();
      iphone(`${fails}.html`);
      await front();
      assert.deepEqual([name(), kept()], [was, before]);
      done();
      await act(() => sent.catch(() => {}));
      await settle();
      assert.deepEqual([name(), kept().length], [`${fails}.html`, 1]);
    }
  });
});

it("finds nothing in a build that is in no share sheet", async () => {
  for (const system of ["ios", "android"] as const) { Platform.OS = system; assert.equal(await takeShare(), undefined); }
  Platform.OS = "ios";
  phone.native.ExpoSharing = { getSharedPayloads() { throw new Error("No app group"); } };
  assert.equal(await takeShare(), undefined);
});
