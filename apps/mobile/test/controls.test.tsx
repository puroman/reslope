import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppState, Dimensions, Keyboard, Platform } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { DataProvider, type Artifact, type Audience, type CommentServer, type Data, type Place, type Version } from "../src/data.ts";
import type { Copy } from "../src/copies.ts";
import type { ToPage } from "../src/artifact-bridge.ts";
import { dropPins, pinsOf } from "../src/pins.ts";
import type { CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import type { Likes, LikesSource } from "@reslope/ui/comments/core/likes";
import { begunComments, sampleComments } from "../src/samples/comments.ts";
import { sampleData, studio, team } from "../src/samples/data.ts";
import { isOnTop } from "../src/from-browser.ts";
import { isBusy } from "../src/parts/busy.ts";
import * as sheets from "../src/parts/sheet.tsx";
import * as androidSheets from "../src/parts/sheet.android.tsx";
import { ArtifactPage } from "../src/screens/artifact.tsx";
import { at as marked, fromScript, heading, toScript } from "./page-script.ts";

const system = Platform.OS;
const refusal = (status: number) => Object.assign(new Error("Refused"), { status });
/** An older server has no comments and no likes. */
const silent: CommentServer = { ...sampleComments(), who: async () => { throw refusal(404); }, likes: { read: async () => { throw refusal(404); }, save: async () => { throw refusal(404); } } };
const settled = () => new Promise(done => setTimeout(done, 5));
const artifact: Artifact = { slug: "a", title: "Title of a", kind: "single", own: true, updatedAt: 0, official: true, pinned: false, page: "/s/a?version=v3" };
const version = (number: number, more: Partial<Version> = {}): Version => ({ id: `v${number}`, number, current: false, official: false, createdAt: Date.now() - 2 * 3_600_000, own: false, author: "Mei Tanaka", ...more });
/** What the page did: where it led, what it shared, what the server was asked. */
let did: string[], kind: string, root: Root, opened: Artifact[], place: Place, world: Partial<Data>, published: boolean, card: string | undefined, versions: Version[] | "unreachable" | "problem", audience: Audience | undefined, refused: Record<string, "missing" | "unreachable" | "problem">, slow: Promise<unknown> | undefined, uses: Record<string, string[]>, discussion: CommentServer, above: number, beside: number, below: number, goal: ComponentProps<typeof ArtifactPage>["goal"], reader = team;

/** As a server before 0.3.1, which does not say where all comments are. So nothing but the question for one place is put into the page. */
const unpinned = (): CommentServer => ({ ...sampleComments(), overview: async () => { throw refusal(404); } });
/** The same one each time that the page is drawn, as in the app. */
const commentServer = () => discussion;
function Page() {
  return (
    <SafeAreaInsetsContext value={{ top: above, right: beside, bottom: below, left: beside }}><DataProvider value={{ ...sampleData, allowsHttp: false, setAllowsHttp() {}, openLibrary() {},
      previewAddress: async (_library, _slug, _signal, { version: id = "v4" }) => {
        did.push(`ask ${id}`);
        await slow;
        return refused[id] ? { ok: false, reason: refused[id] } : { ok: true, address: { url: `https://team.example.test/api/preview/${id}~key/`, versionId: id, binding: "b", expiresAt: Date.now() + 1_800_000, uses: uses[id] } };
      },
      readVersions: async () => { did.push("versions"); return typeof versions === "string" ? { ok: false, reason: versions } : { ok: true, versions }; },
      readDetails: async () => ({ audience }),
      commentServer,
      recents: () => ({ opened, words: [] }), controlsPlace: place, setControlsPlace: next => { place = next; root.render(<Page />); },
      share: (...link) => { did.push(`share ${link.join(" ")}`); }, openInBrowser: (base, page) => { did.push(`browser ${base}${page}`); }, ...world }}>
      <ArtifactPage library={reader} slug="a" title="Title of a" kind={kind} version={card} goal={goal} published={published} onCopies={() => { did.push("copies"); }} onBack={() => {}} onLeave={() => { did.push("leave"); }} />
    </DataProvider></SafeAreaInsetsContext>
  );
}
/** The window has the size of the page's screen, as on a phone. */
const draw = () => act(async () => { Object.assign(Dimensions.get("window"), { width: viewSize.width, height: viewSize.height }); root.render(<Page />); await settled(); });
/** Neither seen nor heard: what a closed group holds. */
const away = (each: Element) => each.closest("[aria-hidden=true]") !== null;
const named = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=button]")].find(each => (each.getAttribute("aria-label") ?? each.textContent) === name && !away(each));
/** The way back can appear where the person has just tapped twice, so it hears nothing at first. */
const later = () => { const now = Date.now() + 400; mock.method(Date, "now", () => now); };
const press = (name: string) => act(async () => { named(name)!.click(); await settled(); });
/** Opens the menu of the group and takes one of its items. */
const menu = async () => { if (named("Show controls")) await press("Show controls"); await press("More"); };
const pick = async (name: string) => { await menu(); await press(name); };
/** Lies over the group while that moves, where it is about to be. */
const early = () => document.querySelector<HTMLElement>("[data-testid=early]")?.parentElement?.style;
const tapEarly = (x: number, y: number) => act(async () => {
  document.querySelector("[data-testid=early]")!.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: Number.parseFloat(early()!.left) + x, clientY: Number.parseFloat(early()!.top) + y }));
  await settled();
});
/** Without what the server was asked. */
const done = () => did.filter(each => !/^(ask|versions)/.test(each));
/** Which of the controls are on the screen. */
const shown = () => ["Show controls", "Back", "Hide controls", "More", "Close the menu", "Share"].filter(named);
it("tells a link from the browser what it shows, while it is on top", async () => {
  const says = () => [isOnTop(reader.id, "a"), isOnTop(reader.id, "a", "v4"), isOnTop(reader.id, "a", "v3"), isOnTop(reader.id, "b"), isOnTop("other", "a")], happens = (what: string) => act(async () => { window.dispatchEvent(new window.Event(what)); });
  versions = [version(4, { current: true }), version(3)];
  card = undefined;
  await visit();
  await act(settled);
  assert.deepEqual(says(), [true, true, false, false, false]);
  await happens("leave");
  assert.ok(!says().includes(true));
  await happens("back");
  assert.deepEqual(says(), [true, true, false, false, false]);
  // An older one is not what a link without a version means.
  await act(async () => root.unmount());
  assert.ok(!says().includes(true));
  root = createRoot(document.querySelector("main")!);
  card = "v3";
  await visit();
  await act(settled);
  assert.deepEqual(says(), [false, false, true, false, false]);
  // A page that did not come can be asked for again.
  await act(async () => root.unmount());
  root = createRoot(document.querySelector("main")!);
  refused = { v3: "unreachable" };
  await draw();
  assert.ok(!says().includes(true));
});

const bare = ["Show controls"], open = ["Back", "Hide controls", "More", "Share"];
const arrives = (top = "#ffffff") => act(async () => {
  webView.told.onLoadStart!({} as never);
  webView.told.onLoadProgress!({ nativeEvent: { progress: 1 } } as never);
  (webView.told as { onPageEdges: (event: object) => void }).onPageEdges({ nativeEvent: { top, bottom: top } });
});
/** The controls over the page are those of the full screen. */
const alone = async () => { if (named("Full screen")) await press("Full screen"); };
const comes = async (top?: string) => { await arrives(top); await alone(); };
const touch = () => act(async () => { document.querySelector("iframe")!.dispatchEvent(new window.Event("touchstart", { bubbles: true })); });
const visit = async () => { await draw(); await comes(); };

beforeEach(() => {
  Platform.OS = "ios";
  [did, kind, opened, place, world, published] = [[], "single", [artifact], { side: "right", height: 0 }, {}, false];
  [card, versions, audience, refused, uses, slow] = ["v3", [version(3, { current: true, official: true })], undefined, {}, {}, undefined];
  [discussion, reader] = [silent, team];
  Object.assign(screenReader, { on: false, at: undefined });
  [viewSize, below, above, beside] = [{ width: 400, height: 800 }, 0, 0, 0];
  dropPins(team.id);
  root = createRoot(document.body.appendChild(document.createElement("main")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  mock.restoreAll();
  Platform.OS = system;
});

it("says that the artifact is published once it is there, and offers its link", async () => {
  published = true;
  await draw();
  assert.doesNotMatch(readable(), /Published/);
  await comes();
  assert.match(readable(), /Published/);
  await press("Share");
  assert.deepEqual(done(), ["share Title of a https://team.example.test/s/a"]);
  assert.doesNotMatch(readable(), /Published/);
});

describe("the bar over an artifact", () => {
  it("is there from the start, gives the page the whole screen and takes it back, also with Android's back", async () => {
    Platform.OS = "android";
    await draw();
    await arrives();
    const there = () => ["Full screen", "Show controls"].map(name => Boolean(named(name)));
    assert.deepEqual([there(), wayBack.length], [[true, false], 0]);
    await press("Full screen");
    assert.deepEqual([there(), wayBack.length], [[false, true], 1]);
    await act(async () => { assert.equal(wayBack.at(-1)!(), true); });
    assert.deepEqual([there(), wayBack.length, done()], [[true, false], 0, []]);
    await press("Full screen");
    await press("Show controls");
    await press("Exit full screen");
    assert.deepEqual(there(), [true, false]);
  });
});

describe("the controls of an artifact", () => {
  it("are one button until the person taps it, and none before the page is there", async () => {
    await draw();
    assert.deepEqual(shown(), []);
    await comes();
    assert.deepEqual(shown(), bare);
    await press("Show controls");
    assert.deepEqual(shown(), open);
    await press("Back");
    assert.deepEqual(done(), []);
    later();
    await press("Back");
    assert.deepEqual(done(), ["leave"]);
  });

  it("become the menu with a tap, and go back the same way", async () => {
    await visit();
    await press("Show controls");
    assert.equal(named("Versions"), undefined);
    await press("More");
    assert.deepEqual([shown(), named("Versions") !== undefined], [["Back", "Hide controls", "Close the menu", "Share"], true]);
    await press("Close the menu");
    assert.deepEqual([shown(), named("Versions")], [open, undefined]);
    // Android's way back closes the menu too, and leaves only after that.
    await press("More");
    await act(async () => { assert.equal(wayBack.at(-1)!(), true); });
    // What is left is the way back from the full screen.
    assert.deepEqual([shown(), wayBack.length], [open, 1]);
    await press("More");
    await press("Hide controls");
    assert.deepEqual(shown(), bare);
  });

  it("go as soon as the page is touched", async () => {
    await visit();
    await press("Show controls");
    await touch();
    assert.deepEqual(shown(), bare);
  });

  it("are not over a page that stopped or did not open, and do not come back by themselves", async () => {
    await visit();
    await press("Show controls");
    await act(async () => { webView.told.onContentProcessDidTerminate!({} as never); });
    assert.deepEqual([shown(), named("Open again") !== undefined], [[], true]);
    await press("Open again");
    await comes();
    assert.deepEqual(shown(), bare);
    await act(async () => { webView.told.onHttpError!({ nativeEvent: { statusCode: 500 } } as never); await settled(); });
    assert.deepEqual([shown(), named("Try again") !== undefined], [[], true]);
  });

  it("share the artifact's own link and never the address of its preview", async () => {
    await visit();
    await press("Show controls");
    await press("Share");
    assert.deepEqual([done(), shown()], [["share Title of a https://team.example.test/s/a?version=v3"], bare]);
  });

  it("are gone before Android's page for sharing stops everything that moves", async () => {
    const system = Platform.OS;
    try {
      Platform.OS = "android";
      await visit();
      await press("Show controls");
      await press("Share");
      assert.deepEqual([done(), shown()], [[], bare]);
      await act(() => new Promise(run => setTimeout(run, 260)));
      assert.deepEqual(done(), ["share Title of a https://team.example.test/s/a?version=v3"]);
    } finally { Platform.OS = system; }
  });

  it("open its page in the browser", async () => {
    await visit();
    await pick("Open in browser");
    assert.deepEqual([done(), shown()], [["browser https://team.example.test/s/a?version=v3"], bare]);
  });

  it("pin the artifact at once, and undo it with a word if the server does not", async () => {
    const answers: ((done: boolean) => void)[] = [], failed = /Couldn’t pin “Title of a”/;
    world = { setPinned: (_, { slug }, pinned) => { did.push(`${pinned ? "pin" : "unpin"} ${slug}`); return new Promise(done => answers.push(done)); } };
    const answer = async (done: boolean) => {
      // As `setPinned` does it.
      opened = [{ ...artifact, pinned: done === did.at(-1)!.startsWith("pin") }];
      await act(async () => { answers.shift()!(done); await settled(); });
    };
    await visit();
    await pick("Pin");
    assert.deepEqual(shown(), bare);
    await menu();
    assert.ok(named("Unpin"));
    // The group says it, whatever its shape is.
    await answer(false);
    assert.ok(named("Pin"));
    assert.match(readable(), failed);
    await touch();
    assert.match(readable(), failed);
    await pick("Pin");
    await answer(true);
    await pick("Unpin");
    assert.deepEqual(done(), ["pin a", "pin a", "unpin a"]);
  });

  it("leave a pin that failed after them to the library", async () => {
    let answer = (_done: boolean) => {};
    world = { setPinned: () => new Promise(done => { answer = done; }) };
    await visit();
    await pick("Pin");
    await act(async () => root.render(null));
    await act(async () => { answer(false); await settled(); });
    assert.equal(pinsOf(team.id).takeFailed()?.artifact.slug, "a");
  });

  it("believe a later answer of the server more than a pin that is done", async () => {
    world = { setPinned: async () => { opened = [{ ...artifact, pinned: true }]; return true; } };
    await visit();
    await pick("Pin");
    await menu();
    assert.ok(named("Unpin"));
    await touch();
    // Somebody took the pin away in a browser, and a list has brought that.
    opened = [artifact];
    await menu();
    assert.ok(named("Pin"));
  });

  it("have no pin for an artifact that the app knows nothing of", async () => {
    opened = [];
    await visit();
    await menu();
    assert.deepEqual(["Pin", "Unpin", "Open in browser"].map(name => Boolean(named(name))), [false, false, true]);
  });

  it("learn from the server what they need of an artifact that a notification has opened", async () => {
    const remembers = { ...world, readDetails: async () => ({ audience: "tenant" as const, card: artifact }), rememberOpened: (_: unknown, card: Artifact) => { did.push(`remember ${card.slug}`); opened = [card, ...opened]; } };
    [world, opened, kind] = [remembers, [], undefined!];
    await visit();
    await menu();
    assert.deepEqual([["Pin", "Keep offline"].map(name => Boolean(named(name))), done()], [[true, true], ["remember a"]]);
    // Who may not open it by themselves gets neither.
    await act(async () => root.unmount());
    root = createRoot(document.querySelector("main")!);
    [opened, did, versions] = [[], [], "problem"];
    await visit();
    await menu();
    assert.deepEqual([["Pin", "Keep offline"].map(name => Boolean(named(name))), done()], [[false, false], []]);
  });

  it("keep a screen reader at the button that opened them, and send it there when they go", async () => {
    await visit();
    await press("Show controls");
    assert.equal(screenReader.at, undefined);
    await touch();
    assert.equal(screenReader.at, "Show controls");
  });

  it("stay while a person with a screen reader touches the page, until they go back once", async () => {
    screenReader.on = true;
    await visit();
    await press("Show controls");
    await touch();
    assert.deepEqual(shown(), open);
    await act(async () => { assert.equal(wayBack.at(-1)!(), true); });
    assert.deepEqual([shown(), done(), wayBack.length], [bare, [], 1]);
    await press("Show controls");
    await act(async () => voiceOverBack!());
    assert.deepEqual([shown(), done()], [bare, []]);
    await act(async () => voiceOverBack!());
    assert.deepEqual(done(), ["leave"]);
  });

  it("leave Android's back to the full screen without a screen reader, also after it was turned off", async () => {
    await visit();
    await press("Show controls");
    assert.equal(wayBack.length, 1);
    await act(async () => screenReader.told!(true));
    assert.equal(wayBack.length, 2);
    await act(async () => screenReader.told!(false));
    assert.equal(wayBack.length, 1);
  });
});

describe("a like for an artifact", () => {
  const entry = () => [...document.querySelectorAll<HTMLElement>("[role=button]")].find(each => /^Liked?(\d|$)/.test(each.textContent!) && !away(each)), says = () => entry()?.textContent, off = () => entry()?.getAttribute("aria-disabled") === "true";
  const tap = async () => { await menu(); await act(async () => { entry()!.click(); await settled(); }); };
  const answer = (act_: () => void) => act(async () => { act_(); await settled(); });
  /** A server that has this many likes, and answers as the test says. */
  function liking(count: number, liked: boolean, more: Partial<LikesSource> = {}) {
    let now = { count, liked };
    const has = (next: typeof now) => now = next, likes: LikesSource = { read: async () => { did.push("likes"); return now; }, save: async on => { did.push(on ? "like" : "take back"); return has({ count: now.count + (on ? 1 : -1), liked: on }); }, ...more };
    discussion = { ...silent, likes };
    return { has };
  }

  it("is in the menu with how many there are, and is given and taken back with a tap", async () => {
    liking(0, false);
    await visit();
    await menu();
    assert.equal(says(), "Like");
    await press("Close the menu");
    await tap();
    assert.deepEqual(shown(), bare);
    await menu();
    assert.equal(says(), "Liked1 like");
    await press("Close the menu");
    await tap();
    await menu();
    assert.deepEqual([says(), done()], ["Like", ["likes", "like", "take back"]]);
  });

  it("stands after the pin and leaves the others in their order", async () => {
    liking(3, true);
    await visit();
    await menu();
    const names = [...document.querySelectorAll<HTMLElement>("[role=button]")].filter(each => !away(each)).map(each => each.textContent!).filter(Boolean);
    assert.deepEqual(names.filter(name => /^(Pin|Like|Keep|Versions|Open)/.test(name)), ["Pin", "Liked3 likes", "Keep offline", "Versions", "Open in browser"]);
  });

  it("is there at once, and a second tap has to wait for the server", async () => {
    const { promise, resolve } = Promise.withResolvers<Likes>();
    liking(2, false, { save: on => { did.push(on ? "like" : "take back"); return promise; } });
    await visit();
    await tap();
    await menu();
    assert.deepEqual([says(), off()], ["Liked3 likes", true]);
    await act(async () => { entry()!.click(); await settled(); });
    assert.deepEqual(done(), ["likes", "like"]);
    // Somebody else has liked it too.
    await answer(() => resolve({ count: 4, liked: true }));
    if (!entry()) await menu();
    assert.deepEqual([says(), off()], ["Liked4 likes", false]);
  });

  it("goes back with a word if there is no answer, and is there again if the server has it", async () => {
    const { has } = liking(2, false, { save: async () => { did.push("like"); throw new Error("No route"); } });
    await visit();
    await tap();
    assert.match(readable(), /Could not confirm your like\. Try again\./);
    await menu();
    assert.deepEqual([says(), off()], ["Like2 likes", false]);
    await press("Close the menu");
    discussion.likes.save = async () => { has({ count: 3, liked: true }); throw refusal(502); };
    await tap();
    await menu();
    assert.equal(says(), "Liked3 likes");
  });

  it("is not there any more once the server has refused it, which the page says", async () => {
    for (const status of [401, 403, 404]) {
      liking(2, false, { save: async () => { throw refusal(status); } });
      await visit();
      await tap();
      assert.match(readable(), /You can’t do that any more\./);
      await menu();
      assert.deepEqual([entry(), named("Versions") !== undefined], [undefined, true]);
      await act(async () => root.render(null));
    }
  });

  it("is not there for who may not see the likes, nor before the server has said how it is", async () => {
    const { promise, resolve } = Promise.withResolvers<Likes>();
    for (const read of [() => Promise.reject(refusal(401)), () => Promise.reject(refusal(404)), () => Promise.reject(new Error("No route")), () => promise]) {
      liking(2, false, { read });
      await act(async () => root.render(null));
      await visit();
      await menu();
      assert.deepEqual([entry(), named("Versions") !== undefined], [undefined, true]);
    }
    await answer(() => resolve({ count: 1, liked: false }));
    assert.equal(says(), "Like1 like");
  });

  it("is off for a copy of the phone, and asks nothing", async () => {
    liking(2, false);
    const copy: Copy = { account: team.id, name: "one", slug: "a", title: "Title of a", kind: "single", version: "v3", number: 3, uses: [], person: "alex", size: 1, keptAt: 0 };
    refused = { v3: "unreachable" };
    world = { copies: { ...sampleData.copies, find: async () => copy, open: () => ({ folder: "one", server: team.baseUrl, path: "/index.html", kept: "{}" }) } };
    await visit();
    await menu();
    assert.deepEqual([says(), off(), done()], ["Like", true, []]);
  });

  it("is one of the account that is on the screen, also if the answer to another one's comes later", async () => {
    const { promise, resolve } = Promise.withResolvers<Likes>(), sent: string[] = [];
    const source = (id: string): LikesSource => ({ read: async () => ({ count: 1, liked: false }), save: on => { sent.push(`${id} ${on}`); return id === "team" ? promise : Promise.resolve({ count: 2, liked: on }); } });
    world = { commentServer: ({ id }) => ({ ...silent, likes: source(id) }) };
    await visit();
    await tap();
    reader = studio;
    await visit();
    await menu();
    assert.equal(says(), "Like1 like");
    await answer(() => resolve({ count: 9, liked: true }));
    assert.deepEqual([says(), sent], ["Like1 like", ["team true"]]);
    await press("Close the menu");
    await tap();
    assert.deepEqual(sent, ["team true", "studio true"]);
  });
});

describe("the button at rest", () => {
  /** Where the surface is drawn: its corner and its size. */
  const surface = (button = "Show controls") => {
    let box = named(button) ?? named("Hide controls")!;
    while (!box.style.width || !box.style.transform || !/px/.test(box.style.width)) box = box.parentElement!;
    return [...box.style.transform.matchAll(/-?[\d.]+/g), ...[box.style.width, box.style.height].map(size => [size])].map(([number]) => Math.round(Number.parseFloat(number!)));
  };
  const at = (button?: string) => surface(button).slice(0, 2);
  /** The finger comes down at 340, 20. */
  const hears = (name: "onBegin" | "onActivate" | "onUpdate" | "onTouchesUp" | "onFinalize", dx = 0, dy = 0) => act(async () => { const at = { absoluteX: 340 + dx, absoluteY: 20 + dy }; finger[name]!({ ...at, changedTouches: [at] }); });
  const drag = async (dx: number, dy: number) => {
    await hears("onBegin");
    await hears("onActivate", dx / 2, dy / 2);
    await hears("onUpdate", dx, dy);
    const during = at();
    await hears("onTouchesUp", dx, dy);
    await hears("onFinalize", dx, dy);
    return during;
  };

  it("follows the finger and goes to the nearer side, where it is the next time too", async () => {
    await visit();
    assert.deepEqual(surface(), [328, 0, 48, 48]);
    assert.deepEqual(await drag(-100, 368), [228, 368]);
    assert.deepEqual([at(), place], [[328, 368], { side: "right", height: 0.5 }]);
    await drag(-200, 0);
    assert.deepEqual([at(), place], [[24, 368], { side: "left", height: 0.5 }]);
    await act(async () => root.render(null));
    await visit();
    assert.deepEqual(at(), [24, 368]);
    assert.deepEqual(shown(), bare);
  });

  it("is where a quick finger is, and goes by where that was lifted", async () => {
    await visit();
    await hears("onBegin");
    await hears("onActivate", -60, 40);
    assert.deepEqual(at(), [268, 40]);
    await hears("onTouchesUp", -240, 368);
    await hears("onFinalize", -60, 40);
    assert.deepEqual([at(), place], [[24, 368], { side: "left", height: 0.5 }]);
  });

  it("stays on the page, and goes back if it was not brought to the other side", async () => {
    await visit();
    assert.deepEqual(await drag(-5000, 5000), [24, 736]);
    assert.deepEqual([at(), place], [[24, 736], { side: "left", height: 1 }]);
    assert.deepEqual(await drag(5000, -5000), [328, 0]);
    await drag(-20, 0);
    assert.deepEqual(at(), [328, 0]);
  });

  it("is at the same part of the height on another screen", async () => {
    [place, viewSize] = [{ side: "left", height: 0.5 }, { width: 800, height: 400 }];
    await visit();
    // Turned, it keeps a little off the upper edge too, where an iPhone has no clock.
    assert.deepEqual(at(), [24, 176]);
  });

  it("goes above the keyboard and back to its place", async () => {
    for (const system of ["ios", "android"] as const) {
      [Platform.OS, place] = [system, { side: "right", height: 1 }];
      await visit();
      const [, low] = at() as [number, number];
      await act(async () => keyboard.keyboardDidShow!({ endCoordinates: { height: 300 } } as never));
      // 48 is its own height.
      assert.equal(at()[1], viewSize.height - 300 - 8 - 48);
      await act(async () => keyboard.keyboardDidHide!({} as never));
      assert.deepEqual([at()[1], place.height], [low, 1]);
      await act(async () => root.render(null));
    }
  });

  it("opens to the middle and its menu into the larger half, and all of it can be dragged", async () => {
    for (const [side, height, button] of [["right", 0, [328, 0]], ["left", 1, [24, 736]], ["right", 0.75, [328, 552]]] as const) {
      place = { side, height };
      await visit();
      await menu();
      const [x, y, width, tall] = surface() as [number, number, number, number], right = side === "left";
      assert.deepEqual([right ? x : x + width, height ? y + tall : y], [right ? button[0] - 4 : button[0] + 52, height ? button[1] + 52 : button[1] - 4], `${side} ${height}`);
      await drag(right ? 300 : -300, height ? -5000 : 0);
      assert.deepEqual(place, { side: right ? "right" : "left", height: height && place.height });
      assert.ok(place.height <= height && surface()[1]! >= -4);
      await act(async () => root.render(null));
    }
  });

  it("does not lie on the way back, and is at its place again when it closes", async () => {
    place = { side: "left", height: 0 };
    await visit();
    await press("Show controls");
    // Beside it, because there is room.
    assert.deepEqual(at(), [24 + 48 + 8, -4]);
    await press("Hide controls");
    assert.deepEqual([at(), place], [[24, 0], { side: "left", height: 0 }]);
    await act(async () => root.render(null));
    viewSize = { width: 320, height: 640 };
    await visit();
    await press("Show controls");
    assert.deepEqual(at(), [20, 48 + 8]);
  });

  it("stands clear of the comments while they are open", async () => {
    // Android's sheet lies on the bar of the system, which is not a part of its six tenths.
    for (const [system, bar] of [["ios", 0], ["android", 48]] as const) {
      [Platform.OS, below, discussion, place] = [system, 48, sampleComments(), { side: "right", height: 1 }];
      await visit();
      await act(settled);
      const [, low] = at("Show controls, 2 unread") as [number, number];
      await press("Show controls, 2 unread");
      await press("Comments, 2 unread");
      assert.equal(at("Show controls, 2 unread")[1], Math.round(0.4 * (viewSize.height - bar)) - 12 - 48);
      await press("Close");
      assert.deepEqual([at("Show controls, 2 unread")[1], place.height], [low, 1]);
      await act(async () => root.render(null));
    }
  });

  it("is measured by what does not move, and leaves the page to the finger where it is not", async () => {
    await visit();
    const [root, ...others] = document.querySelectorAll<HTMLElement>("[data-gestures]");
    assert.deepEqual([others.length, root!.contains(document.querySelector("iframe")), root!.contains(named("Show controls")!)], [0, true, true]);
  });

  it("does not move without a finger that has moved, and only fades with \"Reduce Motion\"", async () => {
    await visit();
    assert.equal(finger.minDistance, 6);
    await hears("onBegin");
    await hears("onTouchesUp", -4, 4);
    await hears("onFinalize");
    assert.deepEqual([at(), place], [[328, 0], { side: "right", height: 0 }]);
    await press("Show controls");
    assert.ok(stillness.moves > 0);
    await press("Hide controls");
    Object.assign(stillness, { on: true, moves: 0, fades: 0 });
    try {
      await press("Show controls");
      assert.deepEqual([surface()[2], stillness.moves, stillness.fades], [206, 0, 1]);
    } finally { stillness.on = false; }
  });

  it("is at its place from the first frame, after a change of version too, and moves there after a drag and a turn", async () => {
    versions = [version(4, { current: true, own: true }), version(3, { official: true })];
    const whole = viewSize, drawn: string[] = [];
    // Every place where it was before the one that it has now.
    const watch = new window.MutationObserver(changes => { for (const { target, oldValue } of changes) if ((target as Element).contains(named("Show controls") ?? null)) drawn.push(...oldValue!.match(/translateX\([^)]*\)/g) ?? []); });
    watch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["style"], attributeOldValue: true });
    try {
      await visit();
      await press("Show controls");
      await press("Open the latest version");
      drawn.length = 0;
      await comes();
      assert.deepEqual([at(), drawn], [[328, 0], []]);
      await act(async () => root.render(null));
      card = undefined;
      await visit();
      assert.deepEqual([at(), drawn], [[328, 0], []]);
      // A movement that stops short of its end shows that there is one.
      stillness.short = 5;
      await drag(-100, 368);
      assert.deepEqual(at(), [323, 363]);
      viewSize = { width: 800, height: 400 };
      await draw();
      assert.deepEqual(at(), [723, 171]);
    } finally { watch.disconnect(); [viewSize, stillness.short] = [whole, 0]; }
  });

  it("gives a quick finger what is about to be there, and the page behind nothing", async () => {
    const whole = viewSize, size = () => [early()!.left, early()!.top, early()!.width, early()!.height].map(Number.parseFloat);
    viewSize = { ...whole, content: 100, named: { Versions: { y: 4, height: 48 }, "Open in browser": { y: 52, height: 48 } } };
    // What moves is still on its way.
    stillness.short = 0.1;
    try {
      await visit();
      assert.equal(early(), undefined);
      await press("Show controls");
      const open = size();
      // The row is drawn from the right: Share, the way out of the full screen, More and "×". The rest of the surface only keeps the touch.
      await tapEarly(180, 2);
      assert.deepEqual([done(), named("More") !== undefined], [[], true]);
      await tapEarly(130, 28);
      assert.ok(named("Close the menu"));
      const [, , width, height] = size();
      assert.deepEqual([open[2], open[3], width, height], [206, 56, 274, 156]);
      await tapEarly(100, 36 + 20);
      await tapEarly(100, 56 + 102);
      assert.deepEqual([done(), named("Close the menu") !== undefined], [[], true]);
      await tapEarly(100, 56 + 70);
      assert.deepEqual([done().length, named("Show controls") !== undefined, early()], [1, true, undefined]);
      assert.match(done()[0]!, /^browser /);
      await press("Show controls");
      await tapEarly(30, 28);
      assert.deepEqual([done().length, named("Show controls") !== undefined], [2, true]);
      assert.match(done()[1]!, /^share /);
      await press("Show controls");
      await tapEarly(180, 28);
      assert.ok(named("Show controls"));
      // It may have been scrolled, so which entry is there is not known.
      viewSize = { ...viewSize, content: 900 };
      await menu();
      await tapEarly(100, 56 + 70);
      assert.deepEqual([done().length, named("Close the menu") !== undefined], [2, true]);
      stillness.short = 0;
      await press("Hide controls");
      await press("Show controls");
      assert.equal(early()!.height, "0px");
    } finally { [viewSize, stillness.short] = [whole, 0]; }
  });

  describe("with the phone turned", () => {
    /** As an iPhone says it: the notch at one side counts at both, and there is no clock. */
    const turn = async () => { [viewSize, above, beside, below] = [{ width: 852, height: 393 }, 0, 59, 21]; await draw(); };
    const upright = async () => { [viewSize, above, beside, below] = [{ width: 393, height: 852 }, 59, 0, 34]; await draw(); };

    it("is in the same corner, clear of the notch and the edges, and so is the way back", async () => {
      for (const [side, height, corner] of [["right", 1, [852 - 63 - 48, 393 - 21 - 48]], ["left", 1, [63, 393 - 21 - 48]], ["right", 0, [852 - 63 - 48, 16]], ["left", 0, [63, 16]]] as const) {
        place = { side, height };
        await upright();
        await comes();
        const before = at();
        await turn();
        assert.deepEqual([at(), place], [corner, { side, height }]);
        await press("Show controls");
        let back = named("Back")!;
        while (!back.style.left) back = back.parentElement!;
        assert.deepEqual([back.style.left, back.style.top], ["63px", "16px"]);
        await press("Hide controls");
        await upright();
        assert.deepEqual(at(), before);
        await act(async () => root.render(null));
      }
    });

    it("has all of its menu on the screen, beside the way back, at every corner", async () => {
      for (const side of ["left", "right"] as const) for (const height of [0, 0.5, 1]) for (const content of [220, 900]) {
        place = { side, height };
        await turn();
        await comes();
        viewSize = { ...viewSize, content };
        await draw();
        await menu();
        const [x, y, width, tall] = surface() as [number, number, number, number], name = `${side} ${height} ${content}`;
        assert.ok(x >= 59 && x + width <= 852 - 59 && y >= 12 && y + tall <= 393 - 17, `${name}: ${x} ${y} ${width} ${tall}`);
        assert.ok(side === "right" || x >= 63 + 48 + 8 || y >= 16 + 48 + 8, `${name} lies on the way back`);
        // Without a way back above it there is room for more.
        if (content === 220) assert.equal(tall, 48 + 8 + 220, name);
        await act(async () => root.render(null));
      }
    });

    it("goes to the nearer side of the page that a panel leaves", async () => {
      await turn();
      await comes();
      await pick("Versions");
      const [before] = at();
      await drag(-100, 0);
      assert.deepEqual([place.side, at()[0]], ["right", before]);
      await drag(-250, 0);
      assert.deepEqual([place.side, at()[0]], ["left", 63]);
    });

    it("keeps the page, the menu and what is said while it turns", async () => {
      await upright();
      await comes();
      await menu();
      const { made } = webView, page = document.querySelector("iframe");
      await turn();
      assert.deepEqual([webView.made, document.querySelector("iframe") === page, named("Close the menu") !== undefined], [made, true, true]);
      await upright();
      assert.deepEqual([webView.made, document.querySelector("iframe") === page, named("Close the menu") !== undefined], [made, true, true]);
    });
  });

  it("scrolls its menu if that is longer than the screen, and then cannot be dragged by it", async () => {
    await visit();
    const whole = viewSize;
    try {
      for (const height of [0, 1]) {
        [place, viewSize] = [{ side: "right", height }, whole];
        await draw();
        await menu();
        const can = [finger.enabled];
        // So narrow that the menu does not fit beside the way back.
        viewSize = { ...whole, width: 320, content: 900 };
        await draw();
        can.push(finger.enabled);
        const [, y, , tall] = surface() as [number, number, number, number];
        await press("Close the menu");
        assert.deepEqual([...can, finger.enabled], [true, false, true]);
        // It is below that, and its buttons are still on the screen.
        assert.deepEqual([y, y + tall], [56, 788], `${height}`);
        await press("Hide controls");
      }
    } finally { viewSize = whole; }
  });

  it("draws all but the number inside of its surface, with the button that stays on top", async () => {
    [discussion, card, versions] = [sampleComments(), "v3", [version(4, { current: true }), version(3, { official: true })]];
    await visit();
    await press("Show controls, 2 unread");
    await press("More");
    const cut = named("Hide controls")!.closest(".overflow-hidden, [data-class*='overflow-hidden']")!, group = cut.parentElement!;
    assert.ok(["Close the menu", "Share", "Comments, 2 unread", "Official · v3. Versions", "Pin"].every(name => cut.contains(named(name)!)));
    // What passes the button while the group opens does not take a quick second tap from it.
    assert.deepEqual([...cut.querySelectorAll("[style*='z-index: 1']")].flatMap(each => [...each.querySelectorAll("[role=button]")].map(button => button.getAttribute("aria-label"))), ["Hide controls"]);
    assert.deepEqual([...group.children].filter(each => each !== cut).map(each => each.textContent), ["", "2"]);
  });
});

describe("the page of a turned phone", () => {
  /** What lies around the page, and its color. */
  const around = () => { let box: HTMLElement = document.querySelector("iframe")!; while (!box.style.paddingLeft) { box = box.parentElement!; if (box === document.body) return; } return [box.style.paddingLeft, box.style.paddingRight, box.style.backgroundColor]; };

  /** The strips beside the page: how wide each is, and its color. */
  const strips = () => ["left", "right"].map(side => { const strip = document.querySelector<HTMLElement>(`[data-testid=beside-${side}]`); return strip && [strip.style.width, strip.style.backgroundColor]; });
  const edges = (colors: { top: string; bottom: string; left?: string; right?: string }) => act(async () => { (webView.told as { onPageEdges: (event: object) => void }).onPageEdges({ nativeEvent: colors }); });

  for (const system of ["ios", "android"] as const) it(`keeps clear of the notch, with the color of its own side beside it, on ${system}`, async () => {
    Platform.OS = system;
    [viewSize, beside, below] = [{ width: 852, height: 393 }, 59, 21];
    await draw();
    await comes("#102030");
    // Before the sides are known.
    assert.deepEqual([around(), strips()], [["59px", "59px", "rgb(16, 32, 48)"], [["59px", "rgb(16, 32, 48)"], ["59px", "rgb(16, 32, 48)"]]]);
    await edges({ top: "#102030", bottom: "", left: "#ffffff", right: "#c2185b" });
    assert.deepEqual(strips(), [["59px", "rgb(255, 255, 255)"], ["59px", "rgb(194, 24, 91)"]]);
    // Upright there are none.
    [viewSize, beside, below] = [{ width: 393, height: 852 }, 0, 34];
    await draw();
    assert.deepEqual(strips(), [null, null]);
  });

  it("has Android's three buttons at its side in the color of that side", async () => {
    Platform.OS = "android";
    [viewSize, above, beside] = [{ width: 800, height: 360 }, 24, 48];
    await draw();
    await comes("#102030");
    await edges({ top: "#102030", bottom: "#ffffff", left: "#ffffff", right: "#102030" });
    assert.deepEqual([bars.clock, bars.buttons], ["light", "light"]);
    await edges({ top: "#102030", bottom: "#102030", left: "#102030", right: "#ffffff" });
    assert.deepEqual([bars.clock, bars.buttons], ["light", "dark"]);
    await edges({ top: "#102030", bottom: "#ffffff" });
    // Upright they are below it.
    [viewSize, beside, below] = [{ width: 360, height: 800 }, 0, 48];
    await draw();
    assert.deepEqual([bars.clock, bars.buttons], ["light", "dark"]);
  });
});

describe("the version on the screen", () => {
  const four = [version(4, { current: true, own: true }), version(3, { official: true }), version(2), version(1)];
  const tag = () => document.querySelector("[aria-label$='. Versions']")?.textContent;
  const row = (name: string) => [...document.querySelectorAll<HTMLElement>("[role=button]")].find(each => each.getAttribute("aria-label")?.startsWith(name));
  /** For the eye and for a screen reader. */
  const viewing = () => ["true", "Viewing"].map((mark, eye) => [...document.querySelectorAll("[aria-selected]")]
    .filter(each => eye ? each.textContent!.includes(mark) : each.getAttribute("aria-selected") === mark).map(each => each.getAttribute("aria-label")));
  const choose = (name: string) => act(async () => { row(name)!.click(); await settled(); });
  /** The page that the web view was given. */
  const page = () => /preview\/(\w+)~key/.exec((webView.told.source as { uri: string }).uri)?.[1];
  beforeEach(() => { versions = four; });

  it("is named beside the button only if it is not the newest", async () => {
    for (const [opens, all, expected] of [
      ["v3", four, "Official · v3"], ["v2", four, "Older · v2"], [undefined, four, undefined], ["v4", [version(4, { current: true, official: true })], undefined],
      // An older server does not number them. One that this person may not read is nothing to talk about.
      ["v3", [version(3, { official: true, number: undefined })], "Official"], ["v2", [version(2, { number: undefined })], "Older"], ["v9", four, undefined], ["v3", "unreachable", undefined],
    ] as const) {
      [card, versions] = [opens, all as Version[]];
      await visit();
      assert.equal(tag(), expected);
      await act(async () => root.render(null));
    }
  });

  it("is asked for only once the page is there, and once for the name and the list", async () => {
    await draw();
    assert.deepEqual(did, ["ask v3"]);
    await comes();
    await press("Official · v3. Versions");
    assert.deepEqual(did, ["ask v3", "versions"]);
    assert.ok(row("Version 4, You, 2 hours ago") && row("Version 3, Official, Mei Tanaka, 2 hours ago"));
  });

  it("keeps its name while the controls are shown, with a way to the newest one", async () => {
    await visit();
    assert.equal(named("Open the latest version"), undefined);
    await press("Show controls");
    assert.deepEqual([tag(), shown()], ["Official · v3", open]);
    await press("Open the latest version");
    await comes();
    assert.deepEqual([page(), tag(), shown()], ["v4", undefined, bare]);
  });

  for (const dark of [false, true]) for (const [name, top, icons] of [["white", "#ffffff", "dark"], ["dark", "#0b1020", "light"]] as const) {
    it(`leaves the clock readable on a ${name} page with Android's list open and closed, in ${dark ? "dark" : "light"} mode`, async () => {
      const own = { ...sheets };
      replaceFile("../src/parts/sheet.tsx", androidSheets);
      [Platform.OS, theme.dark] = ["android", dark];
      try {
        await draw();
        await comes(top);
        assert.deepEqual(bars, { clock: icons, buttons: icons });
        await press("Official · v3. Versions");
        assert.deepEqual(bars, { clock: icons, buttons: icons, sheet: { clock: icons, buttons: dark ? "light" : "dark" } });
        await choose("Version 3");
        assert.deepEqual(bars, { clock: icons, buttons: icons });
      } finally {
        theme.dark = false;
        replaceFile("../src/parts/sheet.tsx", own);
      }
    });
  }

  it("is the one that the list calls open, which also comes from the menu and takes the place of the controls", async () => {
    for (const [opens, name] of [["v2", "Version 2, Mei Tanaka, 2 hours ago"], [undefined, "Version 4, You, 2 hours ago"]] as const) {
      await act(async () => root.render(null));
      [card, did] = [opens, []];
      await visit();
      await pick("Versions");
      assert.deepEqual([shown(), viewing()], [bare, [[name], [name]]]);
    }
    await choose("Version 4");
    assert.deepEqual([page(), row("Version 4"), did], ["v4", undefined, ["ask v4", "versions"]]);
  });

  it("can be another one in the same page, and the way back does not lead through them", async () => {
    await visit();
    for (const [name, id] of [["Version 2", "v2"], ["Version 1", "v1"], ["Version 4", "v4"]] as const) {
      await press(tag() ? `${tag()}. Versions` : "Show controls");
      await choose(name);
      await comes();
      assert.equal(page(), id);
    }
    assert.deepEqual([tag(), phone.went], [undefined, []]);
    await press("Show controls");
    later();
    await press("Back");
    assert.deepEqual(done(), ["leave"]);
  });

  it("stays on the screen if the other one does not open, which the page says", async () => {
    versions = [...four, version(0, { number: undefined })];
    for (const [name, id, words] of [["Version 2", "v2", "Couldn’t open version 2"], ["Version, ", "v0", "Couldn’t open that version"]] as const) for (const why of ["missing", "unreachable", "problem"] as const) {
      refused = { [id]: why };
      await visit();
      const { made } = webView;
      await press("Official · v3. Versions");
      await choose(name);
      // In the place of the name, until the person opens the controls or it is over.
      assert.deepEqual([page(), webView.made, tag(), readable().includes(words)], ["v3", made, undefined, true]);
      // Once is enough.
      await press("Show controls");
      await touch();
      assert.deepEqual([tag(), readable().includes(words)], ["Official · v3", false]);
      await act(async () => root.render(null));
    }
  });

  it("is covered while the server is slow to say where the other one is, and there again if that does not open", async () => {
    const covered = () => Boolean(document.querySelector("[aria-label='Title of a']"));
    for (const why of ["unreachable", undefined] as const) {
      refused = why ? { v2: why } : {};
      await visit();
      const { made } = webView;
      await press("Official · v3. Versions");
      const { promise, resolve } = Promise.withResolvers<void>();
      slow = promise;
      await choose("Version 2");
      assert.deepEqual([covered(), shown(), page(), webView.made, readable().includes("Couldn’t")], [true, [], "v3", made, false]);
      await act(async () => { resolve(); await settled(); });
      if (why) assert.deepEqual([covered(), shown(), page(), webView.made, readable().includes("Couldn’t open version 2")], [false, bare, "v3", made, true]);
      else {
        assert.deepEqual([covered(), page()], [true, "v2"]);
        await comes();
        assert.deepEqual([covered(), tag()], [false, "Older · v2"]);
      }
      // Who leaves meanwhile hears nothing of the answer.
      const late = Promise.withResolvers<void>();
      slow = late.promise;
      await pick("Versions");
      await choose("Version 1");
      did = [];
      await act(async () => root.render(null));
      await act(async () => { late.resolve(); await settled(); });
      assert.deepEqual([did, readable()], [[], ""]);
      slow = undefined;
    }
  });

  it("cannot be chosen any more once a link in the page has led nowhere", async () => {
    refused = { v2: "problem" };
    await visit();
    await press("Official · v3. Versions");
    const { promise, resolve } = Promise.withResolvers<void>();
    slow = promise;
    await act(async () => { webView.told.onHttpError!({ nativeEvent: { statusCode: 404 } } as never); await settled(); });
    assert.equal(row("Version 2"), undefined);
    await act(async () => { resolve(); await settled(); });
    assert.match(readable(), /This page isn’t here/);
  });

  it("does not stay covered if the page fails while the server is asked for another one, whose answer never comes", async () => {
    await visit();
    await press("Official · v3. Versions");
    slow = new Promise(() => {});
    await choose("Version 2");
    slow = undefined;
    await act(async () => { webView.told.onHttpError!({ nativeEvent: { statusCode: 404 } } as never); await settled(); });
    await press("Go to the first page");
    await comes();
    assert.deepEqual([document.querySelector("[aria-label='Title of a']"), shown(), page()], [null, bare, "v3"]);
  });

  it("opens whatever it uses of the server", async () => {
    for (const name of ["connectors", "downloads", "something-new"]) {
      await act(async () => root.render(null));
      [uses, did] = [{ v2: [name] }, []];
      await visit();
      await press("Official · v3. Versions");
      await choose("Version 2");
      assert.deepEqual([page(), "html" in webView.told.source!, done()], [undefined, true, []], name);
    }
  });

  it("opens without its data if this phone's web view cannot be asked for it, and says so once", async () => {
    const needs = /Its live data needs the browser/;
    for (const name of ["db", "user", "connectors", "comments"]) {
      await act(async () => root.render(null));
      [uses, did] = [{ v3: [name] }, []];
      await draw();
      assert.ok("html" in webView.told.source!);
      await act(async () => { webView.told.onError!({} as never); await settled(); });
      assert.equal(page(), "v3");
      assert.doesNotMatch(readable(), needs);
      await comes();
      assert.deepEqual([needs.test(readable()), done()], [name !== "comments", []], name);
      await press("Show controls");
      assert.doesNotMatch(readable(), needs);
      await touch();
      assert.doesNotMatch(readable(), needs);
      await pick("Open in browser");
      assert.deepEqual(done(), ["browser https://team.example.test/s/a?version=v3"]);
    }
  });

  it("is named with a way to the browser if it is a document without pages, and has its versions", async () => {
    [kind, uses] = ["document", { v3: ["downloads"] }];
    await draw();
    assert.equal(document.querySelector("iframe"), null);
    assert.match(readable(), /Title of aThis file can’t be shown hereOpen in browser/);
    assert.deepEqual(done(), []);
    await press("Open in browser");
    assert.deepEqual(done(), ["browser https://team.example.test/s/a?version=v3"]);
    await press("Official · v3. Versions");
    await choose("Version 2");
    await comes();
    assert.deepEqual([page(), /can’t be shown/.test(readable())], ["v2", false]);
  });

  it("can be a document without pages after a dark page, and after another one without", async () => {
    [kind, uses] = ["document", { v2: ["downloads"], v1: ["downloads"] }];
    await draw();
    await comes("#0b1020");
    assert.equal(bars.clock, "light");
    await press("Official · v3. Versions");
    await choose("Version 2");
    assert.deepEqual([tag(), bars.clock, /can’t be shown/.test(readable())], ["Older · v2", "dark", true]);
    await press("Older · v2. Versions");
    await choose("Version 1");
    assert.deepEqual([tag(), /can’t be shown/.test(readable())], ["Older · v1", true]);
  });

  it("is what the person shares and opens in the browser, and the plain link is for the newest", async () => {
    const both = [version(4, { current: true, official: true })];
    for (const [opens, all, link] of [[undefined, four, ""], ["v4", four, ""], ["v3", four, "?version=v3"], ["v2", four, "?version=v2"], ["v4", both, "?version=v4"], ["v3", "problem", "?version=v3"], [undefined, "problem", ""]] as const) {
      [card, versions, did] = [opens, all as Version[], []];
      await visit();
      await press("Show controls");
      await press("Share");
      await pick("Open in browser");
      assert.deepEqual(done(), [`share Title of a https://team.example.test/s/a${link}`, `browser https://team.example.test/s/a${link}`]);
      await act(async () => root.render(null));
    }
  });

  it("can be looked up again after there was no answer, and an answer is not lost to a later error", async () => {
    versions = "unreachable";
    await visit();
    await pick("Versions");
    assert.match(readable(), /Team can’t be reached/);
    versions = "problem";
    await press("Try again");
    assert.match(readable(), /The versions didn’t load/);
    versions = four;
    await press("Try again");
    assert.ok(row("Version 1"));
    versions = "unreachable";
    await choose("Version 2");
    await comes();
    await act(settled);
    assert.equal(tag(), "Older · v2");
  });
});

describe("who can open an artifact", () => {
  it("is a line in the menu that is true, or none", async () => {
    for (const [said, own, line] of [["private", true, "Only you and invited people can open this"], ["private", false, "Only invited people can open this"], ["tenant", true, "Members of this workspace can open this"],
      ["login", true, "Signed-in users can open this"], ["passcode", true, "Opens with a passcode"], ["anyone", true, "Anyone with the link can open this"], ["public", true, "Anyone can open this"], [undefined, true, undefined]] as const) {
      [audience, opened] = [said, [{ ...artifact, own }]];
      await visit();
      await menu();
      assert.equal(/(Only |Members|Signed-in|Opens with|Anyone).*?( open this|passcode)/.exec(readable())?.[0], line);
      await act(async () => root.render(null));
    }
  });
});

/** What the app told its own page around an artifact. */
const toFrame = () => webView.scripts.flatMap(script => { const all: ToPage[] = []; if (script.startsWith("artifactPage(")) new Function("artifactPage", script)((said: ToPage) => { all.push(said); }); return all; });
let speak: (message: object) => Promise<void>;
/** The page asks for something after a tap. Gives the status of the app's answer, or nothing without one. */
async function framed() {
  uses.v3 = ["db"];
  await draw();
  await act(async () => webView.told.onLoad!({} as never));
  let nonce = "", id = 0, save = 0;
  const heard = () => { let last; new Function("artifactPage", webView.scripts.at(-1)!)((said: unknown) => { last = said; }); return last! as { id?: number; status?: number; start: { nonce: string } }; };
  ({ nonce } = heard().start);
  const says = (message: object) => act(async () => { webView.told.onMessage!({ nativeEvent: { data: JSON.stringify({ nonce, id: ++id, ...message }) } } as never); await settled(); });
  speak = says;
  await says({ op: "shown" });
  await act(settled);
  await alone();
  return async (message: object) => {
    // The parts of a file come by themselves.
    if (!("data" in message)) {
      await touch();
      await act(async () => { document.querySelector("iframe")!.dispatchEvent(new window.Event("touchend", { bubbles: true })); });
    }
    await says({ ...message, ..."data" in message && { save } });
    if ("name" in message) save = id;
    const said = heard();
    return said.id === id ? said.status : undefined;
  };
}

describe("a file that an artifact saves", () => {
  const question = () => document.querySelector("[role=alertdialog]")?.textContent, file = { op: "save", name: "My votes.csv", size: 2048 };
  let began: string[], full: boolean;
  beforeEach(() => {
    [began, full] = [[], false];
    world = { beginSave: name => { if (full) throw new Error("No space left"); began.push(name); return { add() {}, keep: async () => true, drop() {} }; } };
  });

  it("is named with its size in a question, and gets a place only after a yes", async () => {
    const wants = await framed();
    await wants(file);
    assert.equal(question(), "Save this file?This artifact wants to save My votes.csv (2 KB).CancelSave");
    await press("Cancel");
    assert.deepEqual([question(), began, webView.scripts.at(-1)!.includes('"status":403')], [undefined, [], true]);
    await wants({ ...file, name: "b.csv" });
    await press("Save");
    assert.deepEqual([question(), began, webView.scripts.at(-1)!.includes('"status":200')], [undefined, ["b.csv"], true]);
  });

  it("is not asked about over something that is open, and nothing opens over the question", async () => {
    discussion = sampleComments();
    const wants = await framed(), compose = { op: "compose", file: "index.html" };
    assert.deepEqual([await wants(compose), await wants(file), question()], [200, 403, undefined]);
    await press("Close");
    await wants(file);
    assert.ok(question());
    assert.equal(await wants(compose), undefined);
    assert.ok(!document.querySelector("[role=dialog]"));
  });

  it("does not open the system's sheet over what the person has opened since, and says that nothing was saved", async () => {
    versions = [version(4, { current: true }), version(3, { official: true })];
    discussion = sampleComments();
    let kept: number, dropped: number;
    world = { openLink: async () => {}, beginSave: () => ({ add() {}, keep: async () => { kept++; return true; }, drop() { dropped++; } }) };
    const wants = await framed(), begin = async () => { await wants({ ...file, size: 3 }); await press("Save"); }, end = () => wants({ op: "part", at: 0, data: "YWJj" });
    const controls = async (name: string) => { await press("Show controls, 2 unread"); await press(name); }, said = () => document.querySelector("main")!.textContent!.includes("The file wasn’t saved");
    /** What the person opens between their yes and the end of the file. The app does not hear when the system's sheet and browser are closed. */
    for (const [opens, closes] of [
      [() => press("Official · v3. Versions"), () => press("Close")], [() => controls("Comments, 2 unread"), () => press("Close")], [() => press("Show controls, 2 unread"), touch],
      [() => controls("Share")], [() => wants({ op: "link", address: "https://news.example.test/" })], [() => app("hidden")],
    ] as const) {
      [kept, dropped] = [0, 0];
      await begin();
      await opens();
      assert.deepEqual([await end(), kept, dropped], [undefined, 0, 1]);
      await app("visible");
      // Under a sheet the message waits until the person can see it.
      assert.equal(said(), !closes || closes === touch);
      await closes?.();
      assert.ok(said());
      await begin();
      assert.deepEqual([await end(), kept, dropped], [200, 1, 1]);
    }
  });

  describe("a link", () => {
    const server = team.baseUrl, card = { ...artifact, slug: "b", title: "Lunch", kind: "document" as const };
    /** Answers the question about the artifact that a link names. */
    let answer: ((card?: Artifact) => Promise<void>) | undefined;
    beforeEach(() => {
      versions = [version(4, { current: true }), version(3)];
      answer = undefined;
      world = {
        openLink: async link => { did.push(`browser ${link}`); }, openLinked: ({ id }, { slug, title, kind }, which) => { did.push(`open ${id} ${slug} ${title} ${kind} ${which}`); },
        readDetails: async ({ id }, slug, signal, which) => slug === "a" && !which ? { audience } : new Promise(done => {
          did.push(`details ${id} ${slug} ${which}`);
          signal.addEventListener("abort", () => done(undefined));
          answer = card => act(async () => { done(card && { card }); await settled(); });
        }),
      };
    });
    const went = () => done().filter(each => /^(open|browser) /.test(each)), questions = () => did.filter(each => each.startsWith("details "));
    const said = () => document.body.textContent!.includes("Loading…");

    it("to another artifact of the server opens it in the app with the same account, and any other the browser", async () => {
      reader = { ...team, id: "second" };
      const wants = await framed(), link = (address: string) => wants({ op: "link", address });
      for (const query of ["", "?version=v1"]) {
        await link(`${server}/s/b${query}`);
        await answer!(card);
      }
      assert.deepEqual([went(), questions()], [["open second b Lunch document undefined", "open second b Lunch document v1"], ["details second b undefined", "details second b v1"]]);
      did = [];
      const others = [`${server}/s/b#part`, `${server}/v/token`, "https://news.example.test/s/b"];
      for (const address of others) await link(address);
      assert.deepEqual([went(), questions()], [others.map(address => `browser ${address}`), []]);
    });

    it("opens the browser if the server does not let this person read that version here, or says nothing", async () => {
      const wants = await framed();
      await wants({ op: "link", address: `${server}/s/b?version=gone` });
      assert.deepEqual(went(), []);
      await answer!();
      assert.deepEqual(went(), [`browser ${server}/s/b?version=gone`]);
    });

    it("opens here if the server asks for a passcode, without a title that the phone does not have", async () => {
      world.readDetails = async (_, slug) => slug === "a" ? { audience } : { passcode: true };
      const wants = await framed();
      await wants({ op: "link", address: `${server}/s/b?version=v1` });
      assert.deepEqual(went(), ["open team b  undefined v1"]);
    });

    it("to the version on the screen opens nothing, and to another version that one", async () => {
      const wants = await framed(), link = (query = "") => wants({ op: "link", address: `${server}/s/a${query}` });
      await link("?version=v3");
      assert.deepEqual([went(), questions()], [[], []]);
      await link("?version=v4");
      await answer!(artifact);
      assert.deepEqual(went(), ["open team a Title of a single v4"]);
      did = [];
      versions = [version(3, { current: true })];
      await act(async () => root.unmount());
      root = createRoot(document.querySelector("main")!);
      await (await framed())({ op: "link", address: `${server}/s/a` });
      assert.deepEqual([went(), questions()], [[], []]);
    });

    it("is asked about once, says after a moment that it loads, and can be given up", async () => {
      const wants = await framed();
      await wants({ op: "link", address: `${server}/s/b` });
      for (const address of [`${server}/s/c`, "https://news.example.test/"]) await wants({ op: "link", address });
      assert.deepEqual([questions(), went(), said()], [["details team b undefined"], [], false]);
      await act(() => new Promise(done => setTimeout(done, 550)));
      assert.ok(said());
      await press("Cancel");
      await answer!(card);
      assert.deepEqual([went(), said()], [[], false]);
      // The next one is followed again.
      await wants({ op: "link", address: `${server}/s/b` });
      await answer!(card);
      assert.equal(went().length, 1);
    });

    for (const [how, leave] of [
      ["opened another page", () => act(async () => { window.dispatchEvent(new window.Event("leave")); })], ["sent the app away", () => app("hidden")],
      ["gone back", () => act(async () => { root.unmount(); root = createRoot(document.querySelector("main")!); })], ["opened the controls", () => press("Show controls")],
    ] as const) it(`opens nothing any more once the person has ${how}`, async () => {
      const wants = await framed();
      for (const found of [card, undefined]) {
        if (how === "gone back" && !found) break;
        await wants({ op: "link", address: `${server}/s/b` });
        const late = answer!;
        await leave();
        if (how === "sent the app away") await app("visible");
        await late(found);
        assert.deepEqual(went(), []);
        await act(async () => { window.dispatchEvent(new window.Event("back")); });
      }
    });

    it("in a comment does the same, and closes the comments over the page", async () => {
      const sample = sampleComments(), sheet = () => document.querySelector("[role=dialog]");
      (await sample.thread("split")).messages.items[0]!.content = { state: "visible", format: "lightweight", body: `${server}/s/b and https://news.example.test/` };
      discussion = sample;
      await visit();
      const tap = async (kind: string, words: string) => {
        const find = () => [...document.querySelectorAll<HTMLElement>(kind)].find(each => !away(each) && (each.getAttribute("aria-label") ?? each.textContent)!.includes(words));
        for (let each = 0; each < 20 && !find(); each++) await act(settled);
        await act(async () => { find()!.click(); await settled(); });
      };
      await tap("[role=button], button", "Show controls");
      await tap("[role=button], button", "Comments, ");
      await tap("[role=button]", "Priya Nair");
      await tap("[role=link]", "https://news");
      await tap("[role=link]", "/s/b");
      await act(() => new Promise(done => setTimeout(done, 550)));
      assert.ok(sheet()!.textContent!.includes("Loading…"));
      await answer!();
      assert.deepEqual([went(), sheet() !== null, said()], [["browser https://news.example.test/", `browser ${server}/s/b`], true, false]);
      await tap("[role=link]", "/s/b");
      await answer!(card);
      assert.deepEqual([went().at(-1), sheet()], ["open team b Lunch document undefined", null]);
    });

    it("in a copy that the phone keeps does the same", async () => {
      const copy = { name: "a", version: "v3", number: 3, uses: [] } as unknown as Copy;
      world.copies = { ...sampleData.copies, find: async () => copy, open: () => ({ path: "/index.html", folder: "f", server, kept: {} }) } as never;
      refused = { v3: "unreachable" };
      await visit();
      const link = async (targetUrl: string) => {
        await touch();
        await act(async () => { document.querySelector("iframe")!.dispatchEvent(new window.Event("touchend", { bubbles: true })); });
        await act(async () => { webView.told.onOpenWindow!({ nativeEvent: { targetUrl } } as never); await settled(); });
      };
      await link(`${server}/s/a?version=v3`);
      for (const found of [card, undefined]) {
        await link(`${server}/s/b`);
        await answer!(found);
      }
      assert.deepEqual(went(), ["open team b Lunch document undefined", `browser ${server}/s/b`]);
    });
  });

  it("tells of a file that came behind another app only when the app is in front again", async () => {
    const wants = await framed(), said = () => document.querySelector("main")!.textContent!.includes("The file wasn’t saved");
    await wants({ ...file, size: 3 });
    await press("Save");
    await app("hidden");
    try {
      assert.deepEqual([await wants({ op: "part", at: 0, data: "YWJj" }), said()], [undefined, false]);
    } finally { await app("visible"); }
    assert.ok(said());
  });

  it("lets nothing of the page open while it is under way", async () => {
    discussion = sampleComments();
    const wants = await framed(), compose = { op: "compose", file: "index.html" };
    await wants({ ...file, size: 3 });
    await press("Save");
    assert.equal(await wants(compose), undefined);
    assert.equal(isBusy(), true, "Nor does a link from the browser");
    assert.equal(await wants({ op: "part", at: 0, data: "YWJj" }), 200);
    assert.equal(isBusy(), false);
    assert.equal(await wants(compose), 200);
  });

  it("goes with its page, and says so if the phone has no room", async () => {
    const wants = await framed();
    full = true;
    await wants(file);
    await press("Save");
    assert.ok(!webView.scripts.at(-1)!.includes("status"));
    await wants(file);
    await act(async () => { webView.told.onContentProcessDidTerminate!({} as never); await settled(); });
    assert.deepEqual([question(), began], [undefined, []]);
  });
});

/** The app goes behind another one, or comes back. */
const app = (state: "hidden" | "visible") => act(async () => { Object.defineProperty(document, "visibilityState", { value: state, configurable: true }); document.dispatchEvent(new window.Event("visibilitychange")); await settled(); });

describe("a file of an uploaded folder that its page offers", () => {
  const question = () => document.querySelector("[role=alertdialog]")?.textContent, says = (text: string) => document.querySelector("main")!.textContent!.includes(text);
  type Loaded = Awaited<ReturnType<Data["loadFile"]>>;
  let loads: { slug: string; version: string; path: string; library: string; signal: AbortSignal; size: (size: number) => void; done: (loaded: Loaded) => void }[], kept: number, dropped: number;
  const file = { add() {}, keep: async () => { kept++; return true; }, drop() { dropped++; } };
  beforeEach(() => {
    [loads, kept, dropped] = [[], 0, 0];
    world = { loadFile: ({ id }, what, signal, size) => new Promise(done => { loads.push({ ...what, library: id, signal, size, done }); signal.addEventListener("abort", () => done({ ok: false, reason: "stopped" })); }) };
  });
  const tap = async () => { await touch(); await act(async () => { document.querySelector("iframe")!.dispatchEvent(new window.Event("touchend", { bubbles: true })); }); };
  /** A folder without shared data, which the web view opens by itself. */
  const plain = async () => {
    await visit();
    return async (path: string) => { await tap(); await act(async () => { webView.told.onMessage!({ nativeEvent: { data: JSON.stringify({ file: `https://team.example.test/api/preview/v3~key/${path}` }) } } as never); await settled(); }); };
  };
  const ends = (loaded: Loaded) => act(async () => { loads.at(-1)!.done(loaded); await settled(); });

  it("is named in a question, and nothing is loaded before a yes", async () => {
    const offers = await plain();
    await offers("data/My%20%20votes.csv");
    assert.equal(question(), "Download file?This artifact wants to save My votes.csv.CancelDownload");
    // The question on the screen stays the one that is answered.
    await offers("b.csv");
    assert.match(question()!, /My votes\.csv/);
    await press("Cancel");
    assert.deepEqual([question(), loads], [undefined, []]);
    await offers("data/My%20%20votes.csv");
    await press("Download");
    assert.deepEqual([question(), loads.map(({ slug, version, path, library }) => [slug, version, path, library])], [undefined, [["a", "v3", "data/My  votes.csv", team.id]]]);
    await offers("b.csv");
    assert.equal(question(), undefined);
    await ends({ ok: true, file });
    assert.deepEqual([kept, dropped], [1, 0]);
    await offers("b.csv");
    assert.ok(question());
  });

  it("comes the same way from the app's own page around a folder with shared data", async () => {
    const wants = await framed();
    await wants({ op: "file", path: "data/a.csv" });
    await press("Download");
    assert.deepEqual(loads.map(({ version, path }) => [version, path]), [["v3", "data/a.csv"]]);
  });

  it("says how much has come of a large one, and the person can end it", async () => {
    const offers = await plain();
    await offers("a.zip");
    await press("Download");
    assert.ok(!says("Downloading…"));
    await act(async () => { loads[0]!.size(2_600_000); await new Promise(done => setTimeout(done, 550)); });
    assert.ok(says("Downloading…") && says("2.4 MB"));
    // A link from the browser would open over the page and end it.
    assert.equal(isBusy(), true);
    await press("Cancel");
    assert.deepEqual([loads[0]!.signal.aborted, says("Downloading…"), says("saved"), isBusy()], [true, false, false, false]);
  });

  it("says why there is none", async () => {
    const offers = await plain();
    for (const [reason, text] of [["missing", "This file isn’t on the server, or isn’t shared with you"], ["large", "Files over 50 MB can’t be saved in the app"], ["unreachable", "The file wasn’t saved. Team can’t be reached."], ["problem", "Couldn’t save this file"]] as const) {
      await offers("a.csv");
      await press("Download");
      await ends({ ok: false, reason });
      assert.ok(says(text), reason);
    }
    await offers("a.csv");
    await press("Download");
    await ends({ ok: true, file: { ...file, keep: async () => { throw new Error("No space left"); } } });
    assert.ok(says("Couldn’t save this file"));
  });

  it("ends with its page: another screen, another version, a page that stopped, or none any more", async () => {
    versions = [version(4, { current: true }), version(3, { official: true })];
    const stops = () => webView.told.onContentProcessDidTerminate!({} as never);
    for (const [answered, leave] of [[false, () => window.dispatchEvent(new window.Event("leave"))], [true, () => window.dispatchEvent(new window.Event("leave"))], [false, stops], [true, stops], [true, () => root.render(null)]] as const) {
      loads.length = 0;
      const offers = await plain();
      await offers("a.csv");
      if (answered) await press("Download");
      await act(async () => { leave(); await settled(); });
      assert.deepEqual([question(), loads.map(({ signal }) => signal.aborted), kept], [undefined, answered ? [true] : [], 0]);
      await act(async () => root.render(null));
    }
    const offers = await plain();
    await offers("a.csv");
    await press("Download");
    await press("Official · v3. Versions");
    await act(async () => { [...document.querySelectorAll<HTMLElement>("[role=button], button")].find(each => /^Version 4/.test(each.getAttribute("aria-label") ?? each.textContent!))!.click(); await settled(); });
    assert.equal(loads.at(-1)!.signal.aborted, true);
  });

  it("is not named over another screen, and again once that is closed", async () => {
    const offers = await plain();
    for (const [event, asks] of [["leave", false], ["back", true]] as const) {
      await act(async () => { window.dispatchEvent(new window.Event(event)); await settled(); });
      await offers("a.csv");
      assert.equal(question() !== undefined, asks, event);
    }
  });

  it("does not hold a person with a screen reader on the page with question after question", async () => {
    screenReader.on = true;
    await visit();
    let asks = 0;
    for (let turn = 0; turn < 12; turn++) {
      await act(async () => { webView.told.onMessage!({ nativeEvent: { data: JSON.stringify({ file: "https://team.example.test/api/preview/v3~key/a.csv" }) } } as never); await settled(); });
      if (question() === undefined) continue;
      asks++;
      await press("Cancel");
    }
    assert.equal(asks, 5);
  });

  it("does not open the system's sheet over what the person has opened since", async () => {
    const offers = await plain();
    await offers("a.csv");
    await press("Download");
    await press("Show controls");
    await ends({ ok: true, file });
    assert.deepEqual([kept, dropped, says("The file wasn’t saved")], [0, 1, true]);
  });

  it("waits for the app to be in front again before the system asks where to, and before a message", async () => {
    const offers = await plain(), ask = async () => { await offers("a.csv"); await press("Download"); await app("hidden"); };
    try {
      await ask();
      await ends({ ok: true, file });
      assert.deepEqual([kept, dropped, says("saved")], [0, 0, false]);
      await app("visible");
      assert.deepEqual([kept, dropped, says("saved")], [1, 0, false]);
      await ask();
      await ends({ ok: false, reason: "unreachable" });
      assert.ok(!says("The file wasn’t saved"));
      await app("visible");
      assert.ok(says("The file wasn’t saved"));
      // What ends a download also ends the wait.
      await ask();
      await ends({ ok: true, file });
      await act(async () => { window.dispatchEvent(new window.Event("leave")); await settled(); });
      assert.deepEqual([kept, dropped], [1, 1]);
      await app("visible");
      assert.deepEqual([kept, dropped], [1, 1]);
    } finally { await app("visible"); }
  });
});

describe("a new version that an artifact publishes", () => {
  const tag = () => document.querySelector("[aria-label$='. Versions']")?.textContent;

  it("leaves the page as it is, which then says that it is an older one", async () => {
    world = { sendFor: () => async () => { versions = [version(4, { current: true }), version(3, { official: false })]; return Response.json({ versionId: "v4" }); } };
    const wants = await framed(), publish = { op: "publish", body: "<h1>Mine</h1>" }, view = document.querySelector("iframe");
    assert.equal(tag(), undefined);
    did = [];
    assert.equal(await wants(publish), 200);
    await act(settled);
    assert.deepEqual([did, tag(), document.querySelector("iframe") === view], [["versions"], "Older · v3", true]);
  });

  it("trusts no earlier list of versions if there is no new one, shares the version on the screen, and asks again with the list", async () => {
    [card, uses.v4] = [undefined, ["db"]];
    const [before, after] = [[version(4, { current: true })], [version(5, { current: true }), version(4)]], link = "share Title of a https://team.example.test/s/a", share = async () => { did = []; await press("Show controls"); await press("Share"); return done(); };
    versions = before;
    const wants = await framed();
    assert.deepEqual(await share(), [link]);
    for (const reply of [Response.json({ versionId: "v5" }), Response.json({ code: "conflict" }, { status: 409 })]) {
      world = { sendFor: () => async () => { versions = "unreachable"; return reply; } };
      await draw();
      await wants({ op: "publish", body: "<h1>Mine</h1>" });
      await act(settled);
      assert.deepEqual([tag(), await share()], [undefined, [`${link}?version=v4`]]);
      did = [];
      await pick("Versions");
      assert.deepEqual([did, Boolean(named("Try again"))], [["versions"], true]);
      await press("Close");
      versions = after;
      await pick("Versions");
      assert.ok(named("Version 5, Mei Tanaka, 2 hours ago"));
      await press("Close");
      assert.equal(tag(), "Older · v4");
    }
    // What was known before a publication that brought nothing new is true again.
    versions = before;
    world = { sendFor: () => async () => Response.json({ code: "quota_exceeded" }, { status: 413 }) };
    await draw();
    await wants({ op: "publish", body: "<h1>Mine</h1>" });
    await act(settled);
    assert.deepEqual([tag(), await share()], [undefined, [link]]);
  });
});

/** What stands beside the page of a turned phone in place of a sheet. */
const panel = () => document.querySelector<HTMLElement>("[data-testid=panel]");
const guard = () => document.querySelector<HTMLElement>("[data-testid=guard]");
/** A tap on none of these sends an iPhone's page to its start, and a tap on the clock still does: the page is not in the guard. */
const keepsPage = (...over: (Element | null | undefined)[]) => {
  assert.deepEqual(over.map(each => Boolean(each && guard()!.contains(each))), over.map(() => true));
  assert.equal(guard()!.contains(document.querySelector("iframe")), false);
};

describe("beside the page of a turned phone", () => {
  const sheet = () => document.querySelector("[role=dialog]"), upright = { width: 393, height: 852 }, wide = { width: 852, height: 393 };
  /** The two styles that say how much of the page's screen is free for it. */
  const page = () => { let box: HTMLElement = document.querySelector("iframe")!; while (!box.style.paddingRight) box = box.parentElement!; return [box.style.paddingRight, box.style.paddingBottom]; };
  const button = () => { let box: HTMLElement = named("Show controls, 2 unread")!; while (!/translate/.test(box.style.transform) || !box.style.width) box = box.parentElement!; return Math.round(Number(/-?[\d.]+/.exec(box.style.transform)![0])); };
  const turn = async (size: { width: number; height: number }) => { [viewSize, beside, below] = size.width > size.height ? [size, 59, 21] : [size, 0, 34]; await draw(); };
  const waitFor = async (is: () => unknown) => { for (let each = 0; each < 20 && !is(); each++) await act(settled); };
  const find = (words: string) => [...document.querySelectorAll<HTMLElement>("[role=button], button")].find(each => !away(each) && (each.getAttribute("aria-label") ?? each.textContent)!.includes(words));
  const comments = async () => { await press("Show controls, 2 unread"); await press("Comments, 2 unread"); await waitFor(() => find("Net revenue closed")); };
  const discuss = async () => { await act(async () => { find("Net revenue closed")!.click(); await settled(); }); await waitFor(() => named("Resolve")); };
  beforeEach(async () => { discussion = sampleComments(); await turn(wide); await comes(); await act(settled); });

  it("the page has its own color at the notch, and none is left at the comments", async () => {
    const strips = () => ["left", "right"].map(side => document.querySelector<HTMLElement>(`[data-testid=beside-${side}]`)?.style.backgroundColor);
    await act(async () => { (webView.told as { onPageEdges: (event: object) => void }).onPageEdges({ nativeEvent: { top: "#102030", bottom: "", left: "#c2185b", right: "#ffffff" } }); });
    assert.deepEqual(strips(), ["rgb(194, 24, 91)", "rgb(255, 255, 255)"]);
    await comments();
    assert.deepEqual(strips(), ["rgb(194, 24, 91)", undefined]);
    // Android's buttons are beyond the comments.
    Platform.OS = "android";
    await draw();
    assert.deepEqual(strips(), ["rgb(194, 24, 91)", "rgb(255, 255, 255)"]);
  });

  it("the page gets no narrower than the phone when that is turned back, and no wider than its room", async () => {
    const least = () => { let box: HTMLElement = document.querySelector("iframe")!; while (!box.style.minWidth) box = box.parentElement!; return [box.style.minWidth, box.style.width, box.style.alignSelf]; };
    const room = () => { const [left, right] = [beside, parseFloat(page()[0]!)]; return viewSize.width - left - right; };
    // The room at the notch and the panel goes only when the app has heard of the turn, and the system has the new size before that.
    assert.deepEqual([least(), room()], [["393px", "100%", "center"], 734]);
    await comments();
    assert.deepEqual([least()[0], room()], ["393px", 409]);
    // A short phone has less beside the comments.
    await turn({ width: 667, height: 375 });
    assert.ok(room() < 375);
    assert.equal(least()[0], `${room()}px`);
    await turn(upright);
    assert.equal(least()[0], "393px");
  });

  for (const open of [false, true]) it(`the page is as wide as an iPhone that is turned back, also before the app hears that the notch is gone, with the comments ${open ? "open" : "closed"}`, async () => {
    const least = () => { let box: HTMLElement = document.querySelector("iframe")!; while (!box.style.minWidth) box = box.parentElement!; return box.style.minWidth; };
    if (open) await comments();
    // The new size with the room of the old one.
    viewSize = upright;
    await draw();
    assert.equal(least(), "393px");
    await turn(upright);
    assert.equal(least(), "393px");
    // A narrow window beside another app can have Android's buttons at its side.
    Platform.OS = "android";
    [viewSize, beside] = [{ width: 260, height: 360 }, 48];
    await draw();
    assert.equal(least(), `${260 - 2 * 48}px`);
  });

  for (const system of ["ios", "android"] as const) it(`the comments are a panel, and the page and its button keep clear of it, on ${system}`, async () => {
    Platform.OS = system;
    await draw();
    const before = page();
    await comments();
    // 40 % and, on an iPhone, what the notch takes of its own space.
    const taken = system === "ios" ? 341 + 43 : 341 + 59;
    assert.deepEqual([sheet(), page()[0]], [null, `${taken}px`]);
    assert.match(panel()!.textContent!, /Comments 4.*Sam Okafor/);
    assert.equal(button(), 852 - taken - 12 - 48);
    assert.equal(screenReader.at, "Comments");
    await press("Close");
    assert.deepEqual([panel(), sheet(), page()], [null, null, before]);
  });

  it("so are the versions, and one that is chosen closes them", async () => {
    versions = [version(4, { current: true }), version(3, { official: true })];
    await act(async () => root.render(null));
    await visit();
    await press("Show controls, 2 unread");
    await press("More");
    await press("Versions");
    assert.equal(sheet(), null);
    assert.match(panel()!.textContent!, /Versions.*Version 4.*Version 3/);
    await act(async () => { find("Version 4")!.click(); await settled(); });
    assert.equal(panel(), null);
  });

  it("a tap on the comments, the versions or a control leaves an iPhone's page where it is", async () => {
    keepsPage(named("Show controls, 2 unread"));
    await comments();
    keepsPage(panel(), named("Close"));
    await press("Close");
    await press("Show controls, 2 unread");
    keepsPage(named("Back"), named("Hide controls"), named("More"));
    await press("More");
    await press("Versions");
    keepsPage(panel(), named("Close"));
    // Fills the screen, as what is in it has its place from there, and takes no touch itself.
    const { position, left, top, right, bottom, pointerEvents } = getComputedStyle(guard()!);
    assert.deepEqual([position, left, top, right, bottom, pointerEvents], ["absolute", "0px", "0px", "0px", "0px", "none"]);
  });

  it("one discussion has the way back to all, and Android's back takes the same steps", async () => {
    Platform.OS = "android";
    await draw();
    await comments();
    await discuss();
    assert.ok(named("Back to comments") && !named("Close"));
    const back = () => act(async () => { assert.equal(wayBack.at(-1)!(), true); await settled(); });
    await back();
    assert.ok(panel() && !named("Back to comments") && find("Net revenue closed"));
    await back();
    assert.deepEqual([panel(), wayBack.length], [null, 1]);
  });

  it("VoiceOver's gesture closes the panel, and not the artifact", async () => {
    await comments();
    await act(async () => { voiceOverBack!(); await settled(); });
    assert.deepEqual([panel(), done()], [null, []]);
  });

  it("what is open goes from the sheet to the panel and back while the phone turns", async () => {
    await turn(upright);
    await comments();
    await discuss();
    for (const [size, aside] of [[wide, true], [upright, false], [wide, true]] as const) {
      await turn(size);
      assert.deepEqual([panel() !== null, sheet() === null, named("Resolve") !== undefined, document.querySelectorAll("textarea").length], [aside, aside, true, 1]);
    }
  });

  it("the sheet of a phone that is turned back is tall while someone types", async () => {
    const tall = () => sheet()!.querySelector("[data-height]")!.getAttribute("data-height") === '"large"';
    await comments();
    await discuss();
    const field = () => document.querySelector("textarea")!;
    await act(async () => { field().focus(); await settled(); });
    await turn(upright);
    assert.equal(tall(), true);
    await turn(wide);
    await act(async () => { field().blur(); await settled(); });
    await turn(upright);
    assert.equal(tall(), false);
  });

  const low = () => sheet()!.querySelector("[data-height]")!.getAttribute("data-height") !== '"large"', area = () => document.querySelector("textarea")!;
  const settles = (time = 320) => act(() => new Promise(done => setTimeout(done, time)));
  const types = (text: string) => act(async () => { Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!.call(area(), text); area().dispatchEvent(new window.Event("input", { bubbles: true })); });
  /** The person begins to write on the upright phone. */
  const begins = async (what: string) => {
    if (what === "an edit") { await press("Edit"); return settles(); }
    await act(async () => { area().focus(); await settled(); });
    if (what === "a begun reply") await types("Half");
  };
  /** The phone says that the field, which can be gone by the time it says so, has lost the keyboard. */
  const blurOf = (field = area()) => {
    const { onBlur } = Object.entries(field).find(([key]) => key.startsWith("__reactProps"))![1] as { onBlur: (event: object) => void };
    return () => onBlur({ nativeEvent: { target: field }, target: field, currentTarget: field });
  };
  const isUp = Keyboard.isVisible;
  afterEach(() => { Keyboard.isVisible = isUp; });
  for (const what of ["an edit", "a begun reply", "an empty reply"]) for (const when of ["before the turn", "on the turned phone", "as it turns back", "after it turned back", "never"]) for (const up of [true, false]) it(`${what} over a turn, with a blur ${when} and the keyboard ${up ? "up" : "closed"}`, async () => {
    await turn(upright);
    await comments();
    await discuss();
    assert.ok(low());
    await begins(what);
    Keyboard.isVisible = () => up;
    const blurs = async (now: string) => { if (when === now) await act(async () => { blurOf()(); await settled(); }); };
    await blurs("before the turn");
    await turn(wide);
    await blurs("on the turned phone");
    const old = blurOf();
    viewSize = upright;
    await act(async () => { if (when === "as it turns back") old(); await draw(); await settled(); });
    if (when === "after it turned back") await act(async () => { old(); await settled(); });
    // One that is told while the keyboard is up is not the person's. With the keyboard closed only the height is kept, and only for what is written.
    const has = up || when === "never" || when === "after it turned back", stands = () => [!low(), document.activeElement === area()];
    assert.deepEqual(stands(), [has || what !== "an empty reply", has]);
    // Nor does a late one of the field that is gone count at the next turn.
    await turn(wide);
    await turn(upright);
    const still = up || when === "never";
    assert.deepEqual(stands(), [still || what !== "an empty reply", still]);
  });

  it("the sheet of a phone that is turned back is as it was for somebody who reads, also with the keyboard for the page", async () => {
    await turn(upright);
    await comments();
    await discuss();
    for (const up of [false, true]) {
      Keyboard.isVisible = () => up;
      await turn(wide);
      await turn(upright);
      assert.deepEqual([low(), document.activeElement === area()], [true, false]);
    }
  });

  for (const [what, writes, ends] of [
    ["Cancel", "an edit", () => press("Cancel")],
    ["an erased reply", "a begun reply", () => types("")],
    ["another discussion", "a begun reply", async () => { await press("Back to comments"); await act(async () => { find("Central Europe")!.click(); await settled(); }); }],
  ] as const) it(`a turned sheet is no longer tall after ${what}`, async () => {
    await turn(upright);
    await comments();
    await discuss();
    await begins(writes);
    await act(async () => { blurOf()(); await settled(); });
    await turn(wide);
    await turn(upright);
    assert.equal(low(), false);
    await turn(wide);
    await ends();
    await settles();
    await turn(upright);
    assert.deepEqual([low(), document.activeElement === area()], [true, false]);
  });

  const scrolled = () => [...document.querySelectorAll("*")].map(({ scrollTop }) => scrollTop).filter(Boolean);
  const scrolls = async (word: string, y: number, drags = false) => {
    let box = find(word)!.parentElement!;
    while (!/overflow-y|scroll|r-WebkitOverflowScrolling/.test(box.className) || box.scrollTop === undefined || !/r-overflowY/.test(box.className)) box = box.parentElement!;
    Object.defineProperties(box, { scrollHeight: { value: 1000, configurable: true }, offsetHeight: { value: 300, configurable: true } });
    await act(async () => { if (drags) box.dispatchEvent(new window.Event("wheel", { bubbles: true })); box.scrollTop = y; box.dispatchEvent(new window.Event("scroll")); await new Promise(done => setTimeout(done, 150)); });
  };
  it("the list and a discussion are at the same part after a turn", async () => {
    await comments();
    await scrolls("Net revenue closed", 250);
    // Android measures what its sheet holds more than once, and at first narrower than it will be.
    for (const content of [1200, 600]) {
      [viewSize, beside, below] = [{ ...upright, content }, 0, 34];
      await draw();
      await act(settled);
      assert.deepEqual(scrolled(), [content / 4]);
    }
    await discuss();
    await scrolls("Show this part", 500);
    [viewSize, beside, below] = [{ ...wide, content: 800 }, 59, 21];
    await draw();
    await act(settled);
    // The list waits below it, a quarter down as before.
    assert.deepEqual(scrolled(), [200, 400]);
  });

  for (const [what, word] of [["list", "Net revenue closed"], ["discussion", "Show this part"]] as const) it(`a drag right after a turn moves the ${what} for good`, async () => {
    await comments();
    if (what === "discussion") await discuss();
    await scrolls(word, 250);
    [viewSize, beside, below] = [{ ...upright, content: 1200 }, 0, 34];
    await draw();
    await act(settled);
    assert.deepEqual(scrolled(), [300]);
    await scrolls(word, 600, true);
    viewSize = { ...upright, content: 800 };
    await draw();
    await act(settled);
    assert.deepEqual(scrolled(), [600]);
    [viewSize, beside, below] = [{ ...wide, content: 500 }, 59, 21];
    await draw();
    await act(settled);
    assert.deepEqual(scrolled(), [300]);
  });

  /** Each row and comment says that it is 70 down, and the end is at 900. */
  const writes = async (text: string) => {
    const field = document.querySelector<HTMLTextAreaElement>("textarea")!;
    await act(async () => { Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!.call(field, text); field.dispatchEvent(new window.Event("input", { bubbles: true })); });
  };
  for (const [what, inside, moves, place] of [
    ["a comment that was just sent", false, async () => { await writes("Ship it"); await press("Send"); }, [70]],
    ["a draft that waits", false, async () => { await discuss(); await writes("Half"); await press("Back to comments"); }, []],
    ["a reply that was just sent", true, async () => { await writes("Yes"); await press("Send"); }, [900]],
    ["the comment that is edited", true, async () => { await press("Edit"); await act(() => new Promise(done => setTimeout(done, 520))); }, [58]],
  ] as const) it(`stays at ${what} right after a turn`, async () => {
    // A server gives a copy, in which a reply is not there before it was read again.
    const sample = sampleComments();
    discussion = { ...sample, list: async (...asked) => structuredClone(await sample.list(...asked)), thread: async (...asked) => structuredClone(await sample.thread(...asked)) };
    await act(async () => root.render(null));
    await visit();
    await comments();
    if (inside) await discuss();
    await scrolls(inside ? "Show this part" : "Net revenue closed", 250);
    [viewSize, beside, below] = [{ ...upright, y: 70, content: 1200 }, 0, 34];
    await draw();
    await act(settled);
    assert.deepEqual(scrolled(), [300]);
    for (const each of document.querySelectorAll("*")) if (each.scrollTop) Object.defineProperty(each, "scrollHeight", { value: 900 });
    await moves();
    await waitFor(() => scrolled().join() === place.join());
    assert.deepEqual(scrolled(), place);
    viewSize = { ...upright, y: 70, content: 800 };
    await draw();
    await act(settled);
    assert.deepEqual(scrolled(), place);
  });

  /** The upright phone places the edited comment at 560 first and at 380 in the end. */
  for (const [what, late, moves, place] of [
    ["is placed soon", 120, undefined, 368],
    ["is placed after the app went there", 565, undefined, 368],
    ["is placed after a drag that came before the app went there", 170, () => scrolls("Show this part", 150, true), 150],
    ["is placed after a drag", 565, () => scrolls("Show this part", 150, true), 150],
    ["is placed after a move that is no drag", 565, async () => { await scrolls("Show this part", 548); await scrolls("Show this part", 150); }, 150],
    ["is placed after the edit has ended", 565, () => press("Cancel"), 548],
  ] as const) it(`the edited comment is in sight after a turn back, unless the person moved: it ${what}`, async () => {
    const wait = (time: number) => act(() => new Promise(done => setTimeout(done, time)));
    const at = async (size: typeof upright, y: number) => { [viewSize, beside, below] = [{ ...size, content: 1800, y }, size === wide ? 59 : 0, size === wide ? 21 : 34]; await draw(); await act(settled); };
    await at(upright, 380);
    await comments();
    await discuss();
    await press("Edit");
    await wait(560);
    assert.deepEqual(scrolled(), [368]);
    await at(wide, 450);
    await wait(560);
    assert.deepEqual(scrolled(), [438]);
    await at(upright, 560);
    await wait(late);
    await moves?.();
    await at(upright, 380);
    await wait(late < 500 ? 565 : 50);
    assert.deepEqual(scrolled(), [place]);
  });

  it("both end above the keyboard, on an iPhone as it comes", async () => {
    const low = () => panel()!.style.paddingBottom;
    await comments();
    assert.equal(low(), "21px");
    await act(async () => keyboard.keyboardWillShow!({ endCoordinates: { height: 206, screenY: 187 } }));
    assert.deepEqual([low(), page()[1]], ["206px", "206px"]);
    await act(async () => keyboard.keyboardWillHide!({ endCoordinates: { height: 206, screenY: 393 } }));
    assert.deepEqual([low(), page()[1]], ["21px", ""]);
    Platform.OS = "android";
    await act(async () => root.render(null));
    await visit();
    await comments();
    await act(async () => keyboard.keyboardDidShow!({ endCoordinates: { height: 196, screenY: 176 } }));
    assert.deepEqual([low(), page()[1]], ["217px", "217px"]);
  });

  it("on Android its heading makes room for the whole field while the keyboard is there", async () => {
    // What the heading has more than the height of its buttons.
    const free = () => named("Close")!.parentElement!.dataset.class!.split(" ").filter(name => /^(p[tby]|min-h)-/.test(name));
    const keys = (on: boolean) => act(async () => {
      if (on) for (const name of ["keyboardWillShow", "keyboardDidShow"]) keyboard[name]?.({ endCoordinates: { height: 196, screenY: 176 } });
      else for (const name of ["keyboardWillHide", "keyboardDidHide"]) keyboard[name]?.({ endCoordinates: { height: 0, screenY: 393 } });
    });
    for (const [system, tight] of [["ios", ["min-h-14", "pt-2", "pb-1"]], ["android", []]] as const) {
      Platform.OS = system;
      await act(async () => root.render(null));
      await visit();
      await comments();
      assert.deepEqual(free(), ["min-h-14", "pt-2", "pb-1"]);
      await keys(true);
      assert.deepEqual(free(), tight, system);
      await keys(false);
      assert.deepEqual(free(), ["min-h-14", "pt-2", "pb-1"]);
    }
  });

  it("the sheet stays under a question until that has its answer", async () => {
    await turn(upright);
    await comments();
    await act(async () => { find("Net revenue closed")!.click(); await settled(); });
    await waitFor(() => named("Resolve"));
    await press("Delete");
    assert.ok(readable().includes("Delete this comment?"));
    await turn(wide);
    assert.deepEqual([panel(), readable().includes("Delete this comment?")], [null, true]);
    await press("Cancel");
    assert.equal(panel(), null);
    await act(() => new Promise(done => setTimeout(done, 520)));
    assert.ok(panel() && !readable().includes("Delete this comment?"));
  });

  it("a small window, as with two apps on the screen, keeps the sheet", async () => {
    await turn({ width: 500, height: 393 });
    await comments();
    assert.deepEqual([panel(), sheet() !== null], [null, true]);
  });
});

describe("the comments of an artifact", () => {
  const sheet = () => document.querySelector("[role=dialog]")?.textContent;
  /** The page, and what the server says about its comments. */
  const visitAll = async () => { await visit(); await act(settled); };
  /** The number is for the eye. The buttons say it themselves. */
  const badge = () => [...document.querySelectorAll("[aria-hidden=true]")].find(each => /^\d+\+?$/.test(each.textContent!))?.textContent;
  const buttons = () => [...document.querySelectorAll("button, [role=button]")].filter(each => !away(each)).map(each => each.getAttribute("aria-label")).filter(name => /unread|Comments|Show controls/.test(name ?? ""));

  it("are said by a number on the button, and open from the controls, which go", async () => {
    discussion = sampleComments();
    await visitAll();
    assert.deepEqual([buttons(), badge()], [["Show controls, 2 unread"], "2"]);
    await press("Show controls, 2 unread");
    assert.deepEqual([buttons(), badge()], [["Comments, 2 unread"], "2"]);
    await press("Comments, 2 unread");
    await act(settled);
    assert.match(sheet()!, /Comments4.*Sam Okafor/);
    assert.ok(!named("Back"));
    await press("Close");
    assert.equal(sheet(), undefined);
    assert.ok(named("Show controls, 2 unread"));
  });

  it("open for a place that the page names after a tap, and not over something else that is open", async () => {
    discussion = sampleComments();
    const wants = await framed(), asks = async () => (await wants({ op: "compose", file: "index.html", target: { kind: "html", schemaVersion: 1, selector: "h1", quote: { exact: "By product" }, viewport: { width: 390, height: 700 } } })) === 200;
    const sheet = () => document.querySelector("[role=dialog]")?.textContent ?? "";
    assert.equal(await asks(), true);
    for (let each = 0; each < 20 && !sheet().includes("By product"); each++) await act(settled);
    assert.match(sheet(), /Comments4.*By product/);
    assert.equal(await asks(), false);
  });

  describe("lead to their place", () => {
    const part = "Show this part: Net revenue closed at $4.82M", gone = "This part isn’t on the page any more.";
    const waitFor = async (name: string) => { for (let each = 0; each < 20 && !named(name); each++) await act(settled); };
    const opens = async () => {
      await press("Show controls, 2 unread");
      await press("Comments, 2 unread");
      const row = () => [...document.querySelectorAll<HTMLElement>("[role=dialog] [role=button], [role=dialog] button")].find(each => (each.getAttribute("aria-label") ?? each.textContent)!.includes("Net revenue closed"));
      for (let each = 0; each < 20 && !row(); each++) await act(settled);
      await act(async () => { row()!.click(); await settled(); });
      await waitFor(part);
    };
    const go = async () => { await press(part); await fromScript({ type: "ready", filePath: "index.html" }); }, asked = () => toScript().flatMap(({ command }) => command.type === "locate" ? [command] : []).at(-1)!;
    const from = (change: (row: CommentThreadDetail) => CommentThreadDetail): CommentServer => { const server = unpinned(); return { ...server, list: async (...which) => { const page = await server.list(...which); return { ...page, items: page.items.map(change) }; }, thread: async (...which) => change(await server.thread(...which)) }; };
    const older = (row: CommentThreadDetail): CommentThreadDetail => ({ ...row, space: { ...row.space, versionId: "v2" }, originalVersion: { number: 2, preview: null } });
    beforeEach(async () => { webView.scripts.length = 0; discussion = unpinned(); await visitAll(); });
    afterEach(() => { goal = undefined; });

    it("with a tap on it: they go away, and the page marks it for a moment", async () => {
      await opens();
      await go();
      assert.ok(sheet());
      const { threadId } = asked();
      await fromScript({ type: "located", threadId, outcome: "exact" }, marked(threadId));
      assert.equal(sheet(), undefined);
      await act(() => new Promise(done => setTimeout(done, 200)));
      assert.ok(webView.scripts.some(script => script.includes("createElement")));
      assert.ok(!webView.scripts.some(script => script.includes("reslopeComments.end()")));
      await fromScript({ type: "places", places: [] });
      assert.ok(webView.scripts.at(-1)!.includes("reslopeComments.end()"));
    });

    it("and stay where they are beside a turned phone's page", async () => {
      [viewSize, beside, below] = [{ width: 852, height: 393 }, 59, 21];
      await draw();
      await press("Show controls, 2 unread");
      await press("Comments, 2 unread");
      const row = () => [...document.querySelectorAll<HTMLElement>("[role=button]")].find(each => each.getAttribute("aria-label")?.includes("Net revenue closed"));
      for (let each = 0; each < 20 && !row(); each++) await act(settled);
      await act(async () => { row()!.click(); await settled(); });
      await waitFor(part);
      await go();
      const { threadId } = asked();
      await fromScript({ type: "located", threadId, outcome: "exact" }, marked(threadId));
      assert.ok(panel() && named(part));
      await act(() => new Promise(done => setTimeout(done, 200)));
      await fromScript({ type: "places", places: [] });
      assert.ok(webView.scripts.at(-1)!.includes("reslopeComments.end()"));
      assert.ok(panel() && named(part) && !readable().includes(gone));
    });

    it("or stay and say that it is not there any more, and of which version it is", async () => {
      for (const [change, text] of [[(row: CommentThreadDetail) => row, gone], [older, `${gone} The comment was written on version 2.`]] as const) {
        discussion = from(change);
        await act(async () => root.render(null));
        await visitAll();
        await opens();
        await go();
        await fromScript({ type: "located", threadId: asked().threadId, outcome: "missing" });
        assert.ok(sheet()!.includes(text));
        assert.ok(announced.includes(text));
        assert.equal(sheet()!.includes("version 2"), change === older);
      }
    });

    describe("in another file", () => {
      /** The questions whether a version has a file. The test answers them. */
      let finds: { url: string; path: string; signal: AbortSignal; say: (has?: boolean) => Promise<void> }[];
      const elsewhere = async () => { await press(part); await fromScript({ type: "ready", filePath: "more/b.html" }); };
      const loads = () => (webView.told.source as { uri: string }).uri;
      beforeEach(async () => {
        finds = [];
        world = { findFile: (_library, { url }, path, signal) => new Promise(done => { finds.push({ url, path, signal, say: has => act(async () => { done(has); await settled(); }) }); }) };
        await act(async () => root.render(null));
        await visitAll();
        webView.made = 0;
        did = [];
      });

      it("open that file of the open version, and go to the part there", async () => {
        await opens();
        await elsewhere();
        assert.deepEqual(finds.map(({ url, path }) => [url, path]), [["https://team.example.test/api/preview/v3~key/", "index.html"]]);
        assert.ok(sheet()!.includes("Loading…"));
        assert.equal(webView.made, 0);
        await finds[0]!.say(true);
        assert.deepEqual([webView.made, loads()], [1, "https://team.example.test/api/preview/v3~key/index.html"]);
        const before = toScript().length;
        await comes();
        assert.ok(toScript().length > before);
        await fromScript({ type: "ready", filePath: "index.html" });
        const { threadId } = asked();
        await fromScript({ type: "located", threadId, outcome: "exact" }, marked(threadId));
        assert.equal(sheet(), undefined);
        assert.deepEqual([did.filter(each => each.startsWith("ask")), webView.made], [[], 1]);
        // The same file opens again when the page has gone on since then.
        await fromScript({ type: "places", places: [] });
        await opens();
        await elsewhere();
        await finds[1]!.say(true);
        assert.equal(webView.made, 2);
      });

      it("say so if the version does not have it or shows another one in its place, and leave the page if there is no answer", async () => {
        await opens();
        for (const [has, text] of [[false, gone], [undefined, "Couldn’t show this part."]] as const) {
          await elsewhere();
          await finds.pop()!.say(has);
          assert.ok(sheet()!.includes(text));
          assert.ok(!sheet()!.includes("Loading…"));
        }
        assert.equal(webView.made, 0);
        await elsewhere();
        await finds.pop()!.say(true);
        await comes();
        await fromScript({ type: "ready", filePath: "main.html" });
        assert.ok(sheet()!.includes(gone));
        assert.deepEqual([finds.length, webView.made], [0, 1]);
      });

      it("but go nowhere once the person has closed them, before the answer or before the page", async () => {
        await opens();
        await elsewhere();
        await press("Back to comments");
        await press("Close");
        assert.ok(finds[0]!.signal.aborted);
        await finds[0]!.say(true);
        assert.equal(webView.made, 0);
        await opens();
        await elsewhere();
        await finds[1]!.say(true);
        await press("Back to comments");
        await press("Close");
        const { length } = webView.scripts;
        await comes();
        assert.deepEqual([webView.made, webView.scripts.length, sheet()], [1, length, undefined]);
      });

      const status = (statusCode: number) => () => webView.told.onHttpError!({ nativeEvent: { statusCode } } as never);
      const reasons: [string, () => void, string][] = [["it cannot be reached", () => webView.told.onError!({} as never), "Try again"], ["it is a download", () => webView.told.onFileDownload!({} as never), "Try again"], ["the server fails", status(500), "Try again"], ["it is not there", status(404), "Go to the first page"]];
      for (const system of ["ios", "android"] as const) for (const [reason, fails, way] of reasons) it(`lead back to the first page if the file does not open: ${reason}, on ${system}`, async () => {
        const first = "https://team.example.test/api/preview/v3~key/";
        Platform.OS = system;
        await act(async () => root.render(null));
        await visitAll();
        await opens();
        await elsewhere();
        await finds.pop()!.say(true);
        assert.equal(loads(), `${first}index.html`);
        await act(async () => { fails(); await settled(); });
        await press(way);
        assert.equal(loads(), first);
        await comes();
        assert.deepEqual([loads(), sheet()], [first, undefined]);
      });

      it("take the last tap for the one that counts", async () => {
        await opens();
        await elsewhere();
        await elsewhere();
        assert.deepEqual(finds.map(({ signal }) => signal.aborted), [true, false]);
        await finds[0]!.say(false);
        assert.ok(!sheet()!.includes(gone));
        await finds[1]!.say(true);
        assert.equal(webView.made, 1);
      });
    });

    describe("in the version that they were written on", () => {
      const open = "Open version 2", tag = "Older · v2";
      const readableBy = (row: CommentThreadDetail): CommentThreadDetail => ({ ...older(row), originalVersion: { number: 2, preview: { entry: "index.html", packagePaths: false } } });
      const misses = async () => { await go(); await fromScript({ type: "located", threadId: asked().threadId, outcome: "missing" }); };
      const again = async (change: typeof older) => {
        discussion = from(change);
        versions = [version(3, { current: true }), version(2)];
        await act(async () => root.render(null));
        await visitAll();
        await opens();
      };

      it("open that version after a tap, go to the part, and say that it is an older one with the way back", async () => {
        await again(readableBy);
        assert.equal(named(open), undefined);
        await misses();
        did = [];
        await press(open);
        assert.deepEqual([did[0], sheet()], ["ask v2", undefined]);
        const before = toScript().length;
        assert.ok(!readable().includes(tag));
        await comes();
        assert.ok(toScript().length > before);
        await fromScript({ type: "ready", filePath: "index.html" });
        const { threadId } = asked();
        await fromScript({ type: "located", threadId, outcome: "exact" }, marked(threadId));
        assert.equal(sheet(), undefined);
        assert.ok(readable().includes(tag));
        await press("Show controls, 2 unread");
        await press("Open the latest version");
        assert.equal(did.filter(each => each.startsWith("ask")).at(-1), "ask v3");
        await comes();
        assert.ok(!readable().includes(tag));
      });

      it("and in another file of it", async () => {
        const paths: string[] = [];
        world = { findFile: async (_library, { url }, path) => { paths.push(url + path); return true; } };
        await again(readableBy);
        await misses();
        await press(open);
        await comes();
        await fromScript({ type: "ready", filePath: "main.html" });
        await act(settled);
        await comes();
        await fromScript({ type: "ready", filePath: "index.html" });
        const { threadId } = asked();
        await fromScript({ type: "located", threadId, outcome: "exact" }, marked(threadId));
        assert.deepEqual(paths, ["https://team.example.test/api/preview/v2~key/index.html"]);
        assert.ok(readable().includes(tag));
      });

      it("but offer none that the person may not open", async () => {
        await again(older);
        await misses();
        assert.ok(sheet()!.includes("version 2"));
        assert.equal(named(open), undefined);
      });

      it("and stay with the page that is there if it does not open", async () => {
        for (const reason of ["missing", "unreachable"] as const) {
          refused = { v2: reason };
          await again(readableBy);
          await misses();
          const { length } = toScript();
          await press(open);
          assert.ok(readable().includes("Couldn’t open version 2"));
          assert.deepEqual([toScript().length, sheet(), named("Show controls") !== undefined || named("Show controls, 2 unread") !== undefined], [length, undefined, true]);
        }
      });

      describe("and so does a comment that was begun there", () => {
        const text = "About the chart", draft = `Draft, ${text}`, field = () => document.querySelector("textarea") as unknown as HTMLTextAreaElement | null;
        const place = { kind: "html", schemaVersion: 1, filePath: "index.html", selector: "#chart", quote: { exact: "The chart" }, viewport: { width: 390, height: 844 } } as const;
        let sent: string[][], kept: () => string[][];
        /** The person reads `here`, and has begun a comment about a place in `there`. */
        const begun = async (here: string, there: string) => {
          const server = sampleComments(), drafts = server.drafts("alex", "report");
          sent = [];
          kept = () => drafts.read().map(({ body, scope, anchor }) => [body, scope.versionId, anchor!.kind]);
          drafts.write([{ kind: "create", scope: { siteId: "report", versionId: there, entry: { kind: "main" } }, anchor: place, body: text, requestId: null, updatedAt: 1 }]);
          discussion = { ...server, create(...given) { sent.push([given[1].body, given[0].scope.versionId, given[0].anchor.kind]); return server.create(...given); } };
          versions = [version(3, { current: true }), version(2)];
          card = here;
          await act(async () => root.render(null));
          await visitAll();
          await press("Show controls, 2 unread");
          await press("Comments, 2 unread");
          await waitFor(draft);
          did = [];
        };

        it("in an older version and in a newer one, with its text and its place, and is sent for there", async () => {
          for (const [here, there] of [["v3", "v2"], ["v2", "v3"]] as const) {
            await begun(here, there);
            assert.equal(field()!.value, "");
            await press(draft);
            assert.deepEqual([did[0], sheet()], [`ask ${there}`, undefined]);
            await comes();
            for (let each = 0; each < 20 && field()?.value !== text; each++) await act(settled);
            assert.deepEqual([field()!.value, field()!.getAttribute("aria-label"), named(draft)], [text, "Add a comment, The chart", undefined]);
            assert.deepEqual([kept(), sent], [[[text, there, "html"]], []]);
            await press("Send");
            await act(settled);
            assert.deepEqual([kept(), sent], [[], [[text, there, "html"]]]);
          }
        });

        it("or goes on here if that version is gone, and stays as it is if it does not open now", async () => {
          refused = { v2: "unreachable" };
          await begun("v3", "v2");
          await press(draft);
          assert.ok(sheet()!.includes("Couldn’t open that version"));
          assert.deepEqual([field()!.value, kept()], ["", [[text, "v2", "html"]]]);
          refused = { v2: "missing" };
          await press(draft);
          assert.ok(sheet()!.includes("That version is gone. Your comment is about the whole artifact now."));
          assert.deepEqual([field()!.value, kept()], [text, [[text, "v3", "document"]]]);
          await press("Send");
          await act(settled);
          assert.deepEqual(sent, [[text, "v3", "document"]]);
        });

        it("but not once the person has chosen another version", async () => {
          refused = { v2: "unreachable" };
          await begun("v3", "v2");
          await press(draft);
          refused = {};
          await act(async () => { document.querySelector<HTMLElement>("[role=dialog] [aria-label=Close]")!.click(); await settled(); });
          for (const name of ["Show controls, 2 unread", "More", "Versions"]) await press(name);
          await act(async () => { [...document.querySelectorAll<HTMLElement>("[role=dialog] [role=button], [role=dialog] button")].find(each => /Version 2/.test(each.getAttribute("aria-label") ?? each.textContent!))!.click(); await settled(); });
          await comes();
          await act(settled);
          assert.deepEqual([did.filter(each => each.startsWith("ask")), sheet()], [["ask v2", "ask v2"], undefined]);
        });
      });

      it("once for two taps, and nowhere once the person has opened the comments again", async () => {
        await again(readableBy);
        await misses();
        let answer = () => {};
        slow = new Promise<void>(done => { answer = done; });
        const button = named(open)!;
        webView.made = 0;
        await act(async () => { button.click(); button.click(); await settled(); });
        await act(async () => { answer(); await settled(); });
        assert.equal(webView.made, 1);
        await comes();
        await press("Show controls, 2 unread");
        await press("Comments, 2 unread");
        const { length } = webView.scripts;
        assert.ok(webView.scripts.at(-1)!.includes("reslopeComments.end()"));
        await act(settled);
        assert.deepEqual([webView.scripts.length, sheet() !== undefined], [length, true]);
      });
    });

    it("but not in another version without its words, which could be anything there", async () => {
      discussion = from(row => { const { quote: _, ...anchor } = row.thread.anchor as Extract<typeof row.thread.anchor, { kind: "html" }>; return { ...older(row), thread: { ...row.thread, anchor } }; });
      await act(async () => root.render(null));
      await visitAll();
      await opens();
      await press(part);
      assert.deepEqual([sheet()!.includes(gone), toScript().length], [true, 0]);
    });

    it("from a notification too", async () => {
      await act(async () => root.render(null));
      goal = { thread: "split", message: "split-2", onThere() {}, onGone() {} };
      await visitAll();
      await waitFor(part);
      await go();
      await fromScript({ type: "located", threadId: asked().threadId, outcome: "exact" });
      assert.equal(sheet(), undefined);
    });

    it("but not once they are closed", async () => {
      await opens();
      await go();
      await press("Back to comments");
      await press("Close");
      assert.ok(webView.scripts.at(-1)!.includes("reslopeComments.end()"));
    });
  });

  describe("on a place", () => {
    const line = "Tap the part you want to comment on.", commentsOpen = async () => { for (let each = 0; each < 20 && !named("Comment on a place"); each++) await act(settled); };
    const starts = async () => { await press("Show controls, 2 unread"); await press("Comments, 2 unread"); await commentsOpen(); await press("Comment on a place"); };
    const asks = () => toScript().at(-1)?.command.type, picking = () => [readable().includes(line), named("Cancel") !== undefined, named("Whole page") !== undefined];
    const finger = (type: string) => act(async () => { document.querySelector("iframe")!.dispatchEvent(Object.assign(new window.Event(type, { bubbles: true }), { pageX: 9, pageY: 9 })); });
    const chooses = async () => {
      await finger("touchstart");
      await finger("touchend");
      await fromScript({ type: "selected", anchor: heading, position: { x: 1, y: 2 } });
      const { command } = toScript().at(-1)!;
      assert.ok(command.type === "locate");
      await fromScript(marked(command.threadId));
      await act(() => new Promise(done => setTimeout(done, 480)));
    };
    beforeEach(async () => { webView.scripts.length = 0; discussion = unpinned(); await visitAll(); });

    it("are begun with a tap in the page, which says what to do and has the way back", async () => {
      assert.equal(webView.scripts.length, 0);
      await starts();
      assert.deepEqual([picking(), sheet(), shown(), badge(), asks()], [[true, true, true], undefined, ["Back"], undefined, "markers"]);
      assert.ok(announced.includes(line));
      await fromScript({ type: "ready", filePath: "index.html" });
      await chooses();
      await commentsOpen();
      assert.deepEqual([picking(), /By product/.test(sheet()!), document.activeElement?.tagName], [[false, false, false], true, "TEXTAREA"]);
      assert.ok(webView.scripts.at(-1)!.includes("reslopeComments.end()"));
      // The next time they open for reading.
      await press("Close");
      await press("Show controls, 2 unread");
      await press("Comments, 2 unread");
      await commentsOpen();
      assert.notEqual(document.activeElement?.tagName, "TEXTAREA");
    });

    it("keep a text that the person is writing, and the keyboard, while the phone turns", async () => {
      await starts();
      await press("Whole page");
      await commentsOpen();
      const field = () => document.querySelector("textarea")!, { made } = webView;
      await act(async () => { Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!.call(field(), "Half a sent"); field().dispatchEvent(new window.Event("input", { bubbles: true })); });
      for (const [size, sides, low, aside] of [[{ width: 852, height: 393 }, 59, 21, true], [{ width: 400, height: 800 }, 0, 0, false]] as const) {
        [viewSize, beside, below] = [size, sides, low];
        await draw();
        assert.deepEqual([panel() !== null, sheet() === undefined, document.querySelectorAll("textarea").length, field().value, document.activeElement === field(), webView.made], [aside, aside, 1, "Half a sent", true, made]);
      }
      // Whoever has put the keyboard away does not get it back.
      await act(async () => field().blur());
      [viewSize, beside, below] = [{ width: 852, height: 393 }, 59, 21];
      await draw();
      assert.deepEqual([panel() !== null, field().value, document.activeElement === field()], [true, "Half a sent", false]);
    });

    it("are about the whole artifact with \"Whole page\", also after another place", async () => {
      await starts();
      await fromScript({ type: "ready", filePath: "index.html" });
      await chooses();
      await commentsOpen();
      await press("Comment on a place");
      await press("Whole page");
      await commentsOpen();
      assert.deepEqual([picking(), /By product/.test(sheet()!), document.activeElement?.tagName], [[false, false, false], false, "TEXTAREA"]);
    });

    describe("are not asked for any more", () => {
      const ended = () => webView.scripts.at(-1)!.includes("reslopeComments.end()");
      /** What the page is asked ten times a second, and what it says now after the person has tapped. */
      const nothingMore = async () => {
        const { length } = webView.scripts, { told } = webView, before = [sheet(), readable()];
        await finger("touchstart");
        await finger("touchend");
        const { channelId, scope } = toScript()[0]!, late = [{ type: "ready", filePath: "index.html" }, { type: "selected", anchor: { ...heading, quote: { exact: "Too late" } }, position: { x: 1, y: 2 } }];
        await act(async () => { told.onMessage!({ nativeEvent: { data: JSON.stringify(late.map(event => ({ protocol: "artifact-comments", schemaVersion: 1, channelId, scope, event }))) } } as never); });
        await act(() => new Promise(done => setTimeout(done, 250)));
        assert.deepEqual([webView.scripts.length, [sheet(), readable()]], [length, before]);
      };
      const ways: Record<string, () => Promise<void>> = {
        "once one is chosen": async () => { await fromScript({ type: "ready", filePath: "index.html" }); await chooses(); await commentsOpen(); assert.match(sheet()!, /By product/); },
        "after ×": () => press("Cancel"),
        "after \"Whole page\"": async () => { await press("Whole page"); await commentsOpen(); },
        "after Android's back": () => act(async () => { assert.equal(wayBack.at(-1)!(), true); }),
        "after VoiceOver's way back": () => act(async () => voiceOverBack!()),
        "in the background": () => act(async () => { away("background"); }),
        "once the frame has another page": () => act(async () => { webView.told.onMessage!({ nativeEvent: { data: "null" } } as never); }),
      };
      const { addEventListener } = AppState, { setInterval: begin, clearInterval: end } = globalThis, asking = new Set<unknown>();
      let away: (state: string) => void;
      beforeEach(() => {
        const waits = new Set<typeof away>();
        away = state => { for (const each of [...waits]) each(state); };
        asking.clear();
        Object.assign(globalThis, {
          setInterval: (...[run, time]: Parameters<typeof begin>) => { const timer = begin(run, time); if (time === 100) asking.add(timer); return timer; },
          clearInterval: (timer: Parameters<typeof end>[0]) => { asking.delete(timer); end(timer); },
        });
        AppState.addEventListener = ((_: string, each: typeof away) => { waits.add(each); return { remove: () => { waits.delete(each); } }; }) as never;
      });
      afterEach(() => { AppState.addEventListener = addEventListener; Object.assign(globalThis, { setInterval: begin, clearInterval: end }); });

      for (const [name, leaves] of Object.entries(ways)) it(name, async () => {
        await starts();
        await leaves();
        assert.deepEqual([picking(), done(), asking.size, ended()], [[false, false, false], [], 0, true]);
        await nothingMore();
      });

      it("once the page has stopped", async () => {
        await starts();
        assert.equal(asking.size, 1);
        await act(async () => { webView.told.onContentProcessDidTerminate!({} as never); await settled(); });
        assert.deepEqual([picking(), asking.size, sheet()], [[false, false, false], 0, undefined]);
      });

      it("once the artifact is left", async () => {
        await starts();
        later();
        await press("Back");
        assert.deepEqual(done(), ["leave"]);
        await act(async () => root.render(null));
        assert.equal(asking.size, 0);
      });

      it("once another version comes", async () => {
        await starts();
        const { made } = webView;
        // The open one is there no more, so the newest takes its place with the first page that is not found.
        refused.v3 = "missing";
        await act(async () => { webView.told.onHttpError!({ nativeEvent: { statusCode: 404 } } as never); await settled(); });
        await act(settled);
        assert.deepEqual([webView.made > made, picking(), asking.size], [true, [false, false, false], 0]);
      });
    });

    it("are chosen without a touch if a screen reader presses them", async () => {
      await starts();
      await fromScript({ type: "ready", filePath: "index.html" });
      await fromScript({ type: "selected", anchor: heading, position: { x: 1, y: 2 } });
      assert.equal(asks(), "select");
      await act(async () => screenReader.told!(true));
      await fromScript({ type: "selected", anchor: heading, position: { x: 1, y: 2 } });
      assert.equal(asks(), "locate");
    });

    it("say so if the page never answers", async () => {
      await starts();
      await act(() => new Promise(done => setTimeout(done, 2700)));
      assert.deepEqual([picking(), readable().includes("Couldn’t choose a place here")], [[false, false, false], true]);
    });

    it("leave the touch to the page, and nothing that the artifact asks for opens meanwhile", async () => {
      await starts();
      await touch();
      assert.deepEqual(picking(), [true, true, true]);
    });
  });

  it("have no number if nothing is unread, and one with a plus if the server left some out", async () => {
    const nothing = { since: 1, snapshotAt: 2, hasMore: false, messages: [], initialized: true };
    discussion = { ...sampleComments(), unread: async () => nothing };
    await visitAll();
    await press("Show controls");
    assert.deepEqual([buttons(), badge()], [["Comments"], undefined]);
    await act(async () => root.render(null));
    discussion = { ...sampleComments(), unread: async () => ({ ...nothing, hasMore: true, messages: [{ id: "m", threadId: "t", createdAt: 2 }] }) };
    await visitAll();
    assert.deepEqual(buttons(), ["Show controls, 1+ unread"]);
  });

  it("have no button while the server does not let the person read them", async () => {
    const all = sampleComments(), no: Partial<CommentServer>[] = [{ who: async () => { throw refusal(401); } }, { who: async () => { throw new Error("No route"); } },
      { access: async scope => ({ ...await all.access(scope), canRead: false }) }, { access: async () => { throw refusal(403); } }];
    for (const change of no) {
      discussion = { ...all, ...change };
      await visitAll();
      await press("Show controls");
      assert.deepEqual(shown(), open);
      assert.deepEqual(buttons(), []);
      await act(async () => root.render(null));
    }
  });

  it("are asked for only over a page that is there, for its version, and go with it", async () => {
    const scopes: string[] = [], all = sampleComments();
    discussion = { ...all, access: async scope => { scopes.push(scope.versionId); return all.access(scope); } };
    await draw();
    assert.deepEqual(scopes, []);
    await comes();
    await act(settled);
    assert.deepEqual(scopes, ["v3"]);
    await press("Show controls, 2 unread");
    await press("Comments, 2 unread");
    await act(settled);
    assert.match(sheet()!, /Sam Okafor/);
    await act(async () => { webView.told.onContentProcessDidTerminate!({} as never); await settled(); });
    assert.equal(sheet(), undefined);
    assert.ok(!buttons().length);
  });
});

describe("the pins on the page", () => {
  const all = "Show controls, 2 unread", size = [0, 0, 400, 400, 800], names = ["Priya Nair", "Sam Okafor", "Mei Tanaka"];
  const pins = () => [...document.querySelectorAll<HTMLElement>("[role=button], button")].filter(each => /^(Comment by|Unsent comment|\d+ comments here)/.test(each.getAttribute("aria-label") ?? "")), pin = (words: string) => pins().find(each => each.getAttribute("aria-label")!.includes(words));
  const waitFor = async (is: () => unknown) => { for (let each = 0; each < 200 && !is(); each++) await act(settled); };
  /** What the page says as the app fetches it: first what its window shows. */
  const says = (view: unknown, ...events: object[]) => act(async () => {
    const { channelId, scope } = toScript().at(-1)!;
    webView.told.onMessage!({ nativeEvent: { data: JSON.stringify([view, ...events.map(event => ({ protocol: "artifact-comments", schemaVersion: 1, channelId, scope, event }))]) } } as never);
    await settled();
  });
  const told = () => toScript().flatMap(({ command }) => command.type === "markers" && command.visible ? [command.markers] : []).at(-1) ?? [];
  const markerOf = (words: string) => told().find(({ anchor }) => anchor.kind === "html" && anchor.quote!.exact.includes(words))!.threadId;
  const lies = (threadId: string, y: number, more: object = {}) => ({ threadId, x: 20, y, width: 200, height: 20, edge: 300, seen: true, ...more }), places = (...those: object[]) => ({ type: "places", places: those });
  const three = (down = 0) => places(lies(markerOf("Net revenue"), 100 + down), lies(markerOf("Central Europe"), 200 + down), lies(markerOf("41 days"), 300 + down));
  const begins = () => says(size, { type: "ready", filePath: "index.html" });
  /** The controls are open, and the page has said where the places are. */
  const comeWith = async (first = all) => { await visit(); await act(settled); await press(first); await waitFor(() => toScript().length); await begins(); await says(size, three()); };
  const follows = () => webView.scripts.filter(script => script.includes("window.postMessage=function")).length - webView.scripts.filter(script => script.includes("reslopeComments.end()")).length;
  const clean = () => assert.deepEqual([pins().length, follows()], [0, 0]);
  let whole: typeof viewSize;
  beforeEach(() => { webView.scripts.length = 0; discussion = sampleComments(); whole = viewSize; });
  afterEach(() => { goal = undefined; viewSize = whole; });

  it("are there with the group, its menu, the comments and the versions, and not with the button alone", async () => {
    await visit();
    await act(settled);
    assert.deepEqual([webView.scripts.length, pins().length], [0, 0]);
    await press(all);
    await waitFor(() => toScript().length);
    await begins();
    await says(size, three());
    assert.deepEqual(pins().map(each => names.find(name => each.getAttribute("aria-label")!.includes(name))), names);
    assert.match(pins()[0]!.getAttribute("aria-label")!, /^Comment by Priya Nair: Can we split .*, Unread$/);
    keepsPage(...pins());
    assert.equal(guard()!.getAttribute("aria-modal"), "false");
    await press("More");
    assert.equal(pins().length, 3);
    await press("Versions");
    assert.equal(pins().length, 3);
    await press("Close");
    clean();
    await press(all);
    await press("Comments, 2 unread");
    await begins();
    await says(size, three());
    assert.equal(pins().length, 3);
    await press("Close");
    clean();
  });

  it("tell the page places and random ids, and nothing else", async () => {
    await comeWith();
    const said = webView.scripts.join("\n");
    for (const secret of [...names, "Can we split", "vienna", "\"split\"", "cycle", "report", "Title of a", "alex"]) assert.ok(!said.includes(secret), secret);
    assert.equal(told().length, 3);
    for (const marker of told()) assert.deepEqual([Object.keys(marker), /^[\da-f-]{36}$/.test(marker.threadId)], [["threadId", "anchor"], true]);
    // The place of one about the whole artifact, or in another file, is not told.
    await press("Hide controls");
    await press(all);
    await waitFor(() => follows() === 1);
    await says(size, { type: "ready", filePath: "other.html" });
    assert.ok(!toScript().slice(-3).some(({ command }) => command.type === "markers" && command.markers.length));
  });

  it("open what the app's own id says, whatever else the page says", async () => {
    await comeWith();
    const own = markerOf("Net revenue");
    await says(size, places(lies(own, 500), lies(own, 600), lies("split", 100), lies(crypto.randomUUID(), 200), lies(markerOf("41 days"), 5000), lies(markerOf("Central Europe"), 300, { seen: false })));
    await waitFor(() => pins().length);
    assert.equal(pins().length, 1);
    await act(async () => { pin("Priya Nair")!.click(); await settled(); });
    await waitFor(() => named("Resolve"));
    assert.match(document.querySelector("[role=dialog]")!.textContent!, /Can we split/);
    // Another one while that is open.
    await begins();
    await says(size, three());
    await waitFor(() => pin("Mei Tanaka"));
    await act(async () => { pin("Mei Tanaka")!.click(); await settled(); });
    await waitFor(() => document.querySelector("[role=dialog]")!.textContent!.includes("as its own bar"));
    assert.match(document.querySelector("[role=dialog]")!.textContent!, /as its own bar/);
  });

  it("are not drawn with numbers that are none, or of a window that has no size", async () => {
    await comeWith();
    for (const view of [undefined, [0, 0, 0, 400, 800], [0, 0, 400, 400], [0, 0, "400", 400, 800], [0, 0, -400, 400, 800], "x"]) {
      await says(view);
      await act(() => new Promise(done => setTimeout(done, 270)));
      assert.equal(pins().length, 0, String(view));
    }
    await says(size);
    await waitFor(() => pins().length);
    assert.equal(pins().length, 3);
  });

  it("stay below an iPhone's clock and battery, also over a page that wants all of the screen", async () => {
    above = 62;
    await comeWith();
    await says(size, places(lies(markerOf("Net revenue"), 20), lies(markerOf("41 days"), 300)));
    await waitFor(() => pins().length);
    const down = (words: string) => [...function* () { for (let each: HTMLElement | null = pin(words)!; each; each = each.parentElement) yield Number.parseFloat(each.style.top); }()].find(top => top > 0);
    assert.deepEqual([down("Priya Nair"), down("Mei Tanaka")], [62, 296]);
  });

  it("go while the page moves, and are back when it has rested for a quarter of a second", async () => {
    await comeWith();
    for (const down of [10, 20, 30]) {
      await says(size, three(down));
      assert.equal(pins().length, 0);
      await act(() => new Promise(done => setTimeout(done, 120)));
      assert.equal(pins().length, 0);
    }
    await act(() => new Promise(done => setTimeout(done, 200)));
    assert.equal(pins().length, 3);
    // It says the same again and again.
    await says(size);
    assert.equal(pins().length, 3);
  });

  describe("are gone at once, and the page is not heard any more,", () => {
    const ways: Record<string, () => Promise<unknown>> = {
      "when the group closes": () => press("Hide controls"),
      "when the page is touched": () => touch(),
      "when the page has gone on": () => act(async () => { webView.told.onMessage!({ nativeEvent: { data: "null" } } as never); }),
      "when the page has stopped": () => act(async () => { webView.told.onContentProcessDidTerminate!({} as never); await settled(); }),
      "when the artifact is left": () => act(async () => root.render(null)),
      "when a place is chosen": async () => { await press("Comments, 2 unread"); await waitFor(() => named("Comment on a place")); await press("Comment on a place"); assert.equal(pins().length, 0); assert.ok(named("Whole page")); await press("Cancel"); },
      "when the person may read no more": async () => { discussion.unread = discussion.access = async () => { throw refusal(403); }; await press("Comments, 2 unread"); await waitFor(() => !pins().length); },
    };
    for (const [name, leave] of Object.entries(ways)) it(name, async () => {
      await comeWith();
      assert.deepEqual([pins().length, follows()], [3, 1]);
      await leave();
      // With the web view all of it is gone.
      if (document.querySelector("iframe")) clean(); else assert.equal(pins().length, 0);
      const { length } = webView.scripts;
      await act(() => new Promise(done => setTimeout(done, 250)));
      assert.equal(webView.scripts.length, length);
    });

    it("when the app is not in front, and are there again with it", async () => {
      const waits = new Set<() => void>(), { addEventListener } = AppState, state = Object.getOwnPropertyDescriptor(AppState, "currentState")!;
      const goes = (now: string) => act(async () => { Object.defineProperty(AppState, "currentState", { value: now, configurable: true }); for (const each of [...waits]) each(); await settled(); });
      AppState.addEventListener = ((_: string, each: () => void) => { waits.add(each); return { remove: () => { waits.delete(each); } }; }) as never;
      try {
        await comeWith();
        await goes("background");
        clean();
        await goes("active");
        await waitFor(() => follows() === 1);
        await begins();
        await says(size, three());
        assert.equal(pins().length, 3);
      } finally { AppState.addEventListener = addEventListener; Object.defineProperty(AppState, "currentState", state); }
    });
  });

  it("begin anew in the next page of the artifact", async () => {
    await comeWith();
    await act(async () => { webView.told.onMessage!({ nativeEvent: { data: "null" } } as never); });
    clean();
    await act(async () => { webView.told.onLoad!({} as never); await settled(); });
    assert.equal(follows(), 1);
    await begins();
    await says(size, three());
    assert.equal(pins().length, 3);
  });

  describe("are not there", () => {
    const opens = async (first = "Show controls") => { await visit(); await act(settled); await press(named(all) ? all : first); await act(() => new Promise(done => setTimeout(done, 60))); };
    it("on a server that does not say where the comments are, which still has comments", async () => {
      discussion = unpinned();
      await opens();
      clean();
      assert.ok(named("Comments, 2 unread"));
    });
    it("for a guest who may not read the comments", async () => {
      const asked: string[] = [];
      discussion = { ...sampleComments(), access: async () => ({ ...await sampleComments().access(undefined as never), canRead: false }), overview: async () => { asked.push("overview"); throw refusal(403); } };
      await opens();
      clean();
      assert.deepEqual(asked, []);
    });
    it("over an artifact with shared data in a web view that is too old for it", async () => {
      uses.v3 = ["db", "preview-frame"];
      await opens();
      clean();
      assert.ok(named("Comments, 2 unread"));
    });
    it("over a copy that the phone keeps", async () => {
      const copy = { name: "a", version: "v3", number: 3, uses: [] } as unknown as Copy;
      world = { copies: { ...sampleData.copies, find: async () => copy, open: () => ({ path: "/index.html", folder: "f", server: "https://team.example.test/", kept: {} }) } as never };
      refused = { v3: "unreachable" };
      await opens("Show controls");
      clean();
    });
  });

  describe("over an artifact with shared data", () => {
    const asked = () => toFrame().flatMap(said => "comments" in said ? [said] : []), last = () => asked().findLast(({ comments }) => comments)!.comments!, turn = () => asked().at(-1)!.turn;
    const sent = () => asked().flatMap(({ comments }) => comments?.command.type === "markers" ? [comments.command] : []), wait = (ms: number) => act(() => new Promise(done => setTimeout(done, ms)));
    const says = async (...events: object[]) => { const { channelId, scope } = last(); await speak({ op: "comments", turn: turn(), said: [size, ...events.map(event => ({ protocol: "artifact-comments", schemaVersion: 1, channelId, scope, event }))] }); };
    const markers = () => sent().at(-1)!.markers, of = (words: string) => markers().find(({ anchor }) => anchor.kind === "html" && anchor.quote!.exact.includes(words))!.threadId;
    const come = async (filePath = "index.html") => { await says({ type: "ready", filePath }); if (markers().length) await says(places(lies(of("Net revenue"), 100), lies(of("Central Europe"), 200), lies(of("41 days"), 300))); };
    beforeEach(async () => { await framed(); webView.scripts.length = 0; });

    it("come with the controls and open what they stand for, and the page is told open places in its own file and random ids", async () => {
      await wait(60);
      assert.deepEqual(asked(), []);
      await press(all);
      await waitFor(() => asked().length);
      await come();
      assert.deepEqual(pins().map(each => names.find(name => each.getAttribute("aria-label")!.includes(name))), names);
      const said = webView.scripts.join("\n");
      // Two of the report's discussions are resolved, and one is about all of it.
      for (const secret of [...names, "Can we split", "Monthly revenue", "9% above plan", "vienna", "\"split\"", "Title of a", "alex", "team.example"]) assert.ok(!said.includes(secret), secret);
      assert.equal(markers().length, 3);
      for (const marker of markers()) assert.deepEqual([Object.keys(marker), /^[\da-f-]{36}$/.test(marker.threadId)], [["threadId", "anchor"], true]);
      const { length } = webView.scripts;
      await act(async () => { pin("Priya Nair")!.click(); await settled(); });
      await waitFor(() => named("Resolve"));
      assert.match(document.querySelector("[role=dialog]")!.textContent!, /Can we split/);
      assert.equal(webView.scripts.length, length, "the page hears nothing of the tap");
    });

    it("are told nothing of another file", async () => {
      await press(all);
      await waitFor(() => asked().length);
      await come("other.html");
      assert.ok(!sent().some(({ markers }) => markers.length));
    });

    for (const [name, leave] of Object.entries({
      "when the controls close": () => press("Hide controls"),
      "when a place is chosen": async () => { await press("Comments, 2 unread"); await waitFor(() => named("Comment on a place")); await press("Comment on a place"); },
    })) it(`go ${name}: the page gets an empty list, and is not heard any more`, async () => {
      await press(all);
      await waitFor(() => asked().length);
      await come();
      assert.equal(pins().length, 3);
      const { length } = asked(), { channelId } = last();
      await leave();
      assert.equal(pins().length, 0);
      const [empty, cancel, end] = asked().slice(length);
      assert.deepEqual([empty?.comments?.command, empty?.comments?.channelId, cancel?.comments?.command, end], [{ type: "markers", markers: [], visible: false }, channelId, { type: "cancel" }, { comments: null, turn: empty?.turn }]);
      // What the app asks while a place is chosen has no place of a comment in it, and is not for pins.
      assert.ok(!asked().slice(length + 3).some(({ comments, follow }) => follow || comments?.command.type === "markers" && comments.command.markers.length));
    });

    it("go with the page, and the next one is asked once after a pause, however often it says that it begins", async () => {
      await press(all);
      await waitFor(() => asked().length);
      await come();
      const channels = () => new Set(asked().flatMap(({ comments }) => comments ? [comments.channelId] : [])).size;
      assert.equal(channels(), 1);
      for (let each = 0; each < 20; each++) await speak({ op: "comments", turn: turn(), said: null });
      assert.deepEqual([pins().length, channels()], [0, 1]);
      await wait(320);
      assert.equal(channels(), 2);
      await come();
      assert.equal(pins().length, 3);
      // The pause that is under way ends with the controls.
      await speak({ op: "comments", turn: turn(), said: null });
      await press("Hide controls");
      const { length } = webView.scripts;
      await wait(400);
      assert.equal(webView.scripts.length, length);
    });

    it("stay away without a word from a page that does not answer, which is asked once a second at most in the end", async () => {
      await press(all);
      const open = document.body.textContent;
      await wait(4500);
      assert.deepEqual([pins().length, document.body.textContent === open], [0, true]);
      const { length } = asked();
      assert.ok(length <= 11, String(length));
      await come();
      assert.equal(pins().length, 3, "and they come when it does answer");
    });

    it("ask the page nothing if the server does not say where the comments are", async () => {
      await act(async () => root.render(null));
      discussion = unpinned();
      await framed();
      webView.scripts.length = 0;
      await press(all);
      await wait(400);
      assert.deepEqual([asked(), pins().length], [[], 0]);
      assert.ok(named("Comments, 2 unread"));
    });
  });

  it("show the person's own draft with a pen, which goes on where they were", async () => {
    [discussion, card] = [begunComments(), "v4"];
    await comeWith();
    const draft = told().filter(({ anchor }) => anchor.kind === "html" && anchor.quote!.exact.includes("Net revenue"))[0]!;
    await says(size, places(lies(draft.threadId, 400)));
    await waitFor(() => pins().length);
    assert.equal(pins()[0]!.getAttribute("aria-label"), "Unsent comment: Is this before or after refunds?");
    await act(async () => { pins()[0]!.click(); await settled(); });
    await waitFor(() => document.querySelector("textarea")?.value);
    assert.equal(document.querySelector("textarea")!.value, "Is this before or after refunds?");
  });

  it("that are too close share one with a number, which asks whose", async () => {
    // The page begins a little below and beside the corner of the screen.
    viewSize = { x: 10, y: 5, width: 380, height: 790 };
    await comeWith();
    await says(size, places(lies(markerOf("Net revenue"), 100, { edge: 40 }), lies(markerOf("41 days"), 110, { edge: 40 })));
    await waitFor(() => pins().length);
    assert.deepEqual(pins().map(each => [each.getAttribute("aria-label"), each.textContent]), [["2 comments here, Unread", "P2"]]);
    await act(async () => { pins()[0]!.click(); await settled(); });
    keepsPage(named("Close"));
    // The page is beside the guard, and VoiceOver leaves out only what is beside a modal view.
    assert.equal(guard()!.getAttribute("aria-modal"), "true");
    const mei = [...document.querySelectorAll<HTMLElement>("[role=button], button")].find(each => each.getAttribute("aria-label")?.startsWith("Mei Tanaka,"))!;
    const place = (each: HTMLElement): number[] => each.style.left ? [each.style.left, each.style.top].map(parseFloat) : place(each.parentElement!), [x, y] = place(pins()[0]!);
    assert.deepEqual(place(mei), [x! + 10, y! + 5], "the list is at the pin");
    await act(async () => { mei.click(); await settled(); });
    await waitFor(() => named("Resolve"));
    assert.match(document.querySelector("[role=dialog]")!.textContent!, /nine of these days/);
  });

  it("that several share put the keyboard away, and what is being written stays", async () => {
    await comeWith();
    await press("Comments, 2 unread");
    await begins();
    await says(size, places(lies(markerOf("Net revenue"), 100), lies(markerOf("41 days"), 110)));
    await waitFor(() => pins().length === 1);
    const field = document.querySelector("textarea")!;
    await act(async () => { field.focus(); Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Half a thought"); field.dispatchEvent(new window.Event("input", { bubbles: true })); await settled(); });
    assert.equal(document.activeElement, field);
    await act(async () => { pins()[0]!.click(); await settled(); });
    assert.notEqual(document.activeElement, field, "the keyboard is away");
    await press("Close");
    assert.equal(document.querySelector("textarea")!.value, "Half a thought");
  });
});

describe("a copy that the phone keeps", () => {
  let copy: Copy | undefined, making: number | undefined, answer: (is: Awaited<ReturnType<Data["copies"]["keep"]>>) => Promise<void>, fails: boolean;
  const heard = new Set<() => void>(), tell = () => { turn++; for (const each of heard) each(); }, told = () => act(async () => { tell(); await settled(); });
  let turn = 0;
  const of = (version: string, number?: number): Copy => ({ account: team.id, name: `copy of ${version}`, slug: "a", title: "Title of a", kind: "folder", version, number, uses: [], person: "alex", size: 10, keptAt: 0 });
  const off = (name: string) => (named(name) as HTMLButtonElement | undefined)?.disabled, wait = (time: number) => act(async () => { await new Promise(done => setTimeout(done, time)); });
  const begin = async () => { await visit(); await menu(); };
  beforeEach(() => {
    [copy, making, fails, kind] = [undefined, undefined, false, "folder"];
    world = { copies: {
      ...sampleData.copies,
      subscribe: listener => { heard.add(listener); return () => { heard.delete(listener); }; }, turn: () => turn, find: async () => copy, all: async () => copy ? [copy] : [], count: () => Number(copy !== undefined), used: () => 616 * 1024 ** 2, outdated: () => false, making: () => making,
      open: ({ name }) => ({ folder: name, server: team.baseUrl, path: "/index.html", kept: "{}" }),
      keep: (_, { slug, number }, version) => { did.push(`keep ${slug} ${version} ${number}`); making = 0; tell(); return new Promise(done => { answer = async is => { making = undefined; if (is.ok) copy = of(version!, number); done(is); tell(); await settled(); }; }); },
      stop: () => { did.push("stop"); }, remove({ version }) { if (fails) throw new Error("The phone cannot do it"); did.push(`remove ${version}`); copy = undefined; tell(); },
    } };
  });
  /** The server is away, and the phone has version 4. */
  const without = async () => { copy = of("v4", 4); refused = { v3: "unreachable" }; await visit(); };

  it("comes with a tap, says how far it is only if that takes a while, and can be stopped", async () => {
    await begin();
    await press("Keep offline");
    assert.deepEqual([done(), readable().includes("Keeping offline…")], [["keep a v3 3"], false]);
    making = 2_340_000;
    await told();
    await wait(520);
    assert.match(readable(), /Keeping offline… 2.2 MB/);
    await press("Cancel");
    assert.equal(done().at(-1), "stop");
    await act(() => answer({ ok: false, reason: "stopped" }));
    assert.doesNotMatch(readable(), /offline/i);
    await pick("Keep offline");
    await act(() => answer({ ok: true }));
    assert.match(readable(), /Kept offline/);
  });

  it("says why there is none, and offers one of a document only if that has pages", async () => {
    for (const [reason, says] of [["room", /No room for this copyYour copies take 616 MB of 1 GB\. Remove some, or free up space on this phone\./], ["problem", /Couldn’t keep this offline/]] as const) {
      await begin();
      await press("Keep offline");
      await act(() => answer({ ok: false, reason }));
      assert.match(readable(), says);
      await act(async () => root.unmount());
      root = createRoot(document.querySelector("main")!);
    }
    kind = "document";
    await begin();
    assert.ok(named("Keep offline"));
    await act(async () => root.unmount());
    root = createRoot(document.querySelector("main")!);
    uses = { v3: ["downloads"] };
    await begin();
    assert.deepEqual([named("Keep offline"), named("Versions") !== undefined], [undefined, true]);
  });

  it("goes with a tap, and is back with another", async () => {
    copy = of("v3", 3);
    await begin();
    await press("Remove offline copy");
    assert.match(readable(), /Copy removed/);
    await press("Undo");
    await act(() => answer({ ok: true }));
    assert.deepEqual([done(), /Kept offline/.test(readable())], [["remove v3", "keep a v3 3"], true]);
    fails = true;
    await pick("Remove offline copy");
    assert.match(readable(), /Couldn’t remove the copy/);
  });

  it("of an earlier version is named where the newer one can take its place", async () => {
    copy = of("v2", 2);
    await begin();
    assert.deepEqual([named("Remove offline copy"), /Your copy is v2/.test(readable())], [undefined, true]);
  });

  it("opens without the server and says so, and what needs the server is there but not now", async () => {
    await without();
    assert.match(readable(), /Offline · v4/);
    assert.equal(webView.told.source && "uri" in webView.told.source && /^reslope-copy:/.test(webView.told.source.uri!), true);
    await menu();
    assert.deepEqual(["Comments, not available offline", "Share, not available offline", "Versions", "Open in browser", "Remove offline copy", "Back"].map(off), [true, true, true, true, false, false]);
    // Nor for a finger that was there before the menu.
    const whole = viewSize;
    viewSize = { ...whole, named: { Versions: { y: -2000, height: 4000 } } };
    try {
      await draw();
      await tapEarly(100, 100);
      await tapEarly(Number.parseFloat(early()!.width) - 28 - 3 * 50, 28);
      assert.ok(named("Close the menu"));
    } finally { viewSize = whole; }
    assert.equal(document.querySelector("[aria-label^='Offline']"), null);
  });

  it("goes only after a question while nothing could bring it back", async () => {
    await without();
    await pick("Remove offline copy");
    assert.deepEqual([done(), /You need a connection to open this artifact again/.test(readable())], [[], true]);
    await press("Remove");
    assert.deepEqual(done(), ["remove v4"]);
  });

  it("stays open when the server is there again, which it says once, with the way to the newer version", async () => {
    const screen = (value: string) => act(async () => { Object.defineProperty(document, "visibilityState", { value, configurable: true }); document.dispatchEvent(new window.Event("visibilitychange")); await settled(); });
    copy = of("v2", 2);
    refused = { v3: "unreachable" };
    await visit();
    refused = {};
    await screen("hidden");
    await screen("visible");
    // An ordinary iOS resume checks the live version after allowing an App Intent to arrive.
    const available = /(There’s a newer version|can be reached again)Open/;
    for (let i = 0; i < 40 && !available.test(readable()); i++) {
      await act(async () => { await new Promise(done => setTimeout(done, 25)); });
    }
    assert.match(readable(), available);
    await press("Open");
    assert.match(webView.told.source && "uri" in webView.told.source ? webView.told.source.uri! : "", /preview\/v3~key/);
  });

  it("gives its place to another page if it is taken away while it is open", async () => {
    await without();
    refused = {};
    copy = undefined;
    await told();
    assert.match(webView.told.source && "uri" in webView.told.source ? webView.told.source.uri! : "", /preview\/v3~key/);
  });
});
