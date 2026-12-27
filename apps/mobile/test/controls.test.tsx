import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Animated, PanResponder, Platform } from "react-native";
import { DataProvider, type Artifact, type Audience, type CommentServer, type Data, type Place, type Version } from "../src/data.ts";
import type { Copy } from "../src/copies.ts";
import { dropPins, pinsOf } from "../src/pins.ts";
import { sampleComments } from "../src/samples/comments.ts";
import { sampleData, team } from "../src/samples/data.ts";
import { ArtifactPage } from "../src/screens/artifact.tsx";

const system = Platform.OS;
const refusal = (status: number) => Object.assign(new Error("Refused"), { status });
/** An older server has no comments. */
const silent = { ...sampleComments(), who: async () => { throw refusal(404); } };
const settled = () => new Promise(done => setTimeout(done, 5));
const artifact: Artifact = { slug: "a", title: "Title of a", kind: "single", own: true, updatedAt: 0, official: true, pinned: false, page: "/s/a?version=v3" };
const version = (number: number, more: Partial<Version> = {}): Version => ({ id: `v${number}`, number, current: false, official: false, createdAt: Date.now() - 2 * 3_600_000, own: false, author: "Mei Tanaka", ...more });
/** What the page did: where it led, what it shared, what the server was asked. */
let did: string[], kind: string, root: Root, opened: Artifact[], place: Place, world: Partial<Data>, published: boolean, card: string | undefined, versions: Version[] | "unreachable" | "problem", audience: Audience | undefined, refused: Record<string, "missing" | "unreachable" | "problem">, slow: Promise<unknown> | undefined, uses: Record<string, string[]>, discussion: CommentServer, moves: { mock: { calls: { arguments: Parameters<typeof PanResponder.create> }[] }; restore: () => void } & object;

function Page() {
  return (
    <DataProvider value={{ ...sampleData, allowsHttp: false, setAllowsHttp() {}, openLibrary() {},
      previewAddress: async (_library, _slug, _signal, { version: id = "v4" }) => {
        did.push(`ask ${id}`);
        await slow;
        return refused[id] ? { ok: false, reason: refused[id] } : { ok: true, address: { url: `https://team.example.test/api/preview/${id}~key/`, versionId: id, binding: "b", expiresAt: Date.now() + 1_800_000, uses: uses[id] } };
      },
      readVersions: async () => { did.push("versions"); return typeof versions === "string" ? { ok: false, reason: versions } : { ok: true, versions }; },
      readAudience: async () => audience,
      commentServer: () => discussion,
      recents: () => ({ opened, words: [] }), controlsPlace: place, setControlsPlace: next => { place = next; root.render(<Page />); },
      share: (...link) => { did.push(`share ${link.join(" ")}`); }, openInBrowser: (base, page) => { did.push(`browser ${base}${page}`); }, ...world }}>
      <ArtifactPage library={team} slug="a" title="Title of a" kind={kind} version={card} published={published} onCopies={() => { did.push("copies"); }} onBack={() => {}} onLeave={() => { did.push("leave"); }} />
    </DataProvider>
  );
}
const draw = () => act(async () => { root.render(<Page />); await settled(); });
const named = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=button]")].find(each => (each.getAttribute("aria-label") ?? each.textContent) === name);
const press = (name: string) => act(async () => { named(name)!.click(); await settled(); });
/** Without what the server was asked. */
const done = () => did.filter(each => !/^(ask|versions)/.test(each));
/** Which of the controls are on the screen. */
const shown = () => ["Show controls", "Back", "Share", "More"].filter(name => name === "More" ? document.querySelector("[data-icon=ellipsis]")?.closest("nav") : named(name));
const bare = ["Show controls"], open = ["Back", "Share", "More"];
const comes = (top = "#ffffff") => act(async () => {
  webView.told.onLoadStart!({} as never);
  webView.told.onLoadProgress!({ nativeEvent: { progress: 1 } } as never);
  (webView.told as { onPageEdges: (event: object) => void }).onPageEdges({ nativeEvent: { top, bottom: top } });
});
const touch = () => act(async () => { document.querySelector("iframe")!.dispatchEvent(new window.Event("touchstart", { bubbles: true })); });
const visit = async () => { await draw(); await comes(); };

beforeEach(() => {
  Platform.OS = "ios";
  [did, kind, opened, place, world, published] = [[], "single", [artifact], { side: "right", height: 0 }, {}, false];
  [card, versions, audience, refused, uses, slow] = ["v3", [version(3, { current: true, official: true })], undefined, {}, {}, undefined];
  discussion = silent;
  Object.assign(screenReader, { on: false, at: undefined });
  viewSize = { width: 400, height: 800 };
  dropPins(team.id);
  moves = mock.method(PanResponder, "create") as never;
  root = createRoot(document.body.appendChild(document.createElement("main")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  (moves as unknown as { mock: { restore: () => void } }).mock.restore();
  Platform.OS = system;
});

it("says that the artifact is published once it is there, and offers its link", async () => {
  published = true;
  await draw();
  assert.doesNotMatch(document.body.textContent!, /Published/);
  await comes();
  assert.match(document.body.textContent!, /Published/);
  await press("Share");
  assert.deepEqual(done(), ["share Title of a https://team.example.test/s/a"]);
  assert.doesNotMatch(document.body.textContent!, /Published/);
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
    assert.deepEqual(done(), ["leave"]);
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

  it("open its page in the browser", async () => {
    await visit();
    await press("Show controls");
    await press("Open in browser");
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
    await press("Show controls");
    await press("Pin");
    assert.deepEqual(shown(), bare);
    await press("Show controls");
    assert.ok(named("Unpin"));
    await touch();
    // Nobody could see it under the open controls.
    await press("Show controls");
    await answer(false);
    assert.ok(named("Pin"));
    assert.doesNotMatch(document.body.textContent!, failed);
    await touch();
    assert.match(document.body.textContent!, failed);
    // Once is enough.
    await press("Show controls");
    await touch();
    assert.doesNotMatch(document.body.textContent!, failed);
    await press("Show controls");
    await press("Pin");
    await answer(true);
    await press("Show controls");
    assert.ok(named("Unpin"));
    await press("Unpin");
    assert.deepEqual(done(), ["pin a", "pin a", "unpin a"]);
  });

  it("leave a pin that failed under them to the library", async () => {
    let answer = (_done: boolean) => {};
    world = { setPinned: () => new Promise(done => { answer = done; }) };
    await visit();
    await press("Show controls");
    await press("Pin");
    await press("Show controls");
    await act(async () => { answer(false); await settled(); });
    await act(async () => root.render(null));
    assert.equal(pinsOf(team.id).takeFailed()?.artifact.slug, "a");
  });

  it("believe a later answer of the server more than a pin that is done", async () => {
    world = { setPinned: async () => { opened = [{ ...artifact, pinned: true }]; return true; } };
    await visit();
    await press("Show controls");
    await press("Pin");
    await press("Show controls");
    assert.ok(named("Unpin"));
    await touch();
    // Somebody took the pin away in a browser, and a list has brought that.
    opened = [artifact];
    await press("Show controls");
    assert.ok(named("Pin"));
  });

  it("have no pin for an artifact that the app knows nothing of", async () => {
    opened = [];
    await visit();
    await press("Show controls");
    assert.deepEqual(["Pin", "Unpin", "Open in browser"].map(name => Boolean(named(name))), [false, false, true]);
  });

  it("send a screen reader to the way back, and then to the button again", async () => {
    await visit();
    assert.equal(screenReader.at, undefined);
    await press("Show controls");
    assert.equal(screenReader.at, "Back");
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
    assert.deepEqual([shown(), done(), wayBack.length], [bare, [], 0]);
    await press("Show controls");
    await act(async () => voiceOverBack!());
    assert.deepEqual([shown(), done()], [bare, []]);
    await act(async () => voiceOverBack!());
    assert.deepEqual(done(), ["leave"]);
  });

  it("leave Android's back to the system without a screen reader, also after it was turned off", async () => {
    await visit();
    await press("Show controls");
    assert.equal(wayBack.length, 0);
    await act(async () => screenReader.told!(true));
    assert.equal(wayBack.length, 1);
    await act(async () => screenReader.told!(false));
    assert.equal(wayBack.length, 0);
  });
});

describe("the button at rest", () => {
  /** Its corner, as it is drawn. */
  const at = () => { let box = named("Show controls")!; while (!box.style.left && !box.style.right) box = box.parentElement!; return [box.style.left ? Number.parseFloat(box.style.left) : viewSize.width - Number.parseFloat(box.style.right) - 48, Number.parseFloat(box.style.top)]; };
  const finger = () => moves.mock.calls.at(-1)!.arguments[0];
  const take = () => act(async () => finger().onPanResponderGrant!({} as never, { dx: 0, dy: 0 } as never));
  const drag = async (dx: number, dy: number) => {
    await take();
    await act(async () => finger().onPanResponderMove!({} as never, { dx, dy } as never));
    const during = at();
    await act(async () => { finger().onPanResponderRelease!({} as never, { dx, dy } as never); await new Promise(done => setTimeout(done, 250)); });
    return during;
  };

  it("follows the finger and goes to the nearer side, where it is the next time too", async () => {
    await visit();
    assert.deepEqual(at(), [328, 0]);
    assert.deepEqual(await drag(-100, 368), [228, 368]);
    assert.deepEqual([at(), place], [[328, 368], { side: "right", height: 0.5 }]);
    await drag(-200, 0);
    assert.deepEqual([at(), place], [[24, 368], { side: "left", height: 0.5 }]);
    await act(async () => root.render(null));
    await visit();
    assert.deepEqual(at(), [24, 368]);
    assert.deepEqual(shown(), bare);
  });

  it("stays on the page, and 24 points from the side where Android's gesture begins", async () => {
    await visit();
    assert.deepEqual(await drag(-5000, 5000), [24, 736]);
    assert.deepEqual([at(), place], [[24, 736], { side: "left", height: 1 }]);
    assert.deepEqual(await drag(5000, -5000), [328, 0]);
  });

  it("is at the same part of the height on another screen", async () => {
    [place, viewSize] = [{ side: "left", height: 0.5 }, { width: 800, height: 400 }];
    await visit();
    assert.deepEqual(at(), [24, 168]);
  });

  it("goes on from where it is drawn if the finger takes it on its way to a side", async () => {
    await visit();
    // Without a phone the way takes no time, so this one ends in the middle.
    const glide = mock.method(Animated, "timing", ((drawn: Animated.ValueXY) => ({ start: () => drawn.setValue({ x: 100, y: 200 }) })) as never);
    await drag(-200, 300);
    glide.mock.restore();
    assert.equal(place.side, "left");
    await take();
    await act(async () => finger().onPanResponderMove!({} as never, { dx: 5, dy: 7 } as never));
    assert.deepEqual(at(), [105, 207]);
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

  it("takes the finger from a tap only after it has moved", async () => {
    await visit();
    const takes = (dx: number, dy: number) => finger().onMoveShouldSetPanResponder!({} as never, { dx, dy } as never);
    assert.deepEqual([takes(3, 3), takes(0, 9), takes(-9, 0)], [false, true, true]);
    // The tap has it from the start, and hears that it lost it.
    assert.deepEqual([finger().onStartShouldSetPanResponder, finger().onStartShouldSetPanResponderCapture], [undefined, undefined]);
  });

  it("keeps a drag that is under way when it is drawn again", async () => {
    await visit();
    const { length } = moves.mock.calls;
    await comes("#000000");
    assert.equal(moves.mock.calls.length, length);
  });
});

describe("the version on the screen", () => {
  const four = [version(4, { current: true, own: true }), version(3, { official: true }), version(2), version(1)];
  const tag = () => document.querySelector("[aria-label$='. Versions']")?.textContent;
  const row = (name: string) => [...document.querySelectorAll<HTMLElement>("[role=button]")].find(each => each.getAttribute("aria-label")?.startsWith(name));
  const text = () => document.body.textContent!;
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

  it("keeps its name while the controls are shown, where it hides none of them", async () => {
    for (const [side, height, top] of [["left", 0, 56], ["right", 0, 0], ["left", 1, 800 - 74 - 48], ["right", 0.5, 368]] as const) {
      place = { side, height };
      await visit();
      await press("Show controls");
      assert.deepEqual([tag(), shown()], ["Official · v3", open]);
      let box = row("Official")!;
      while (!box.style.top) box = box.parentElement!;
      assert.ok(Math.abs(Number.parseFloat(box.style.top) - top) <= 16, `${side} ${height}: ${box.style.top}`);
      assert.deepEqual(place, { side, height });
      await act(async () => root.render(null));
    }
  });

  it("does not stay pressed after a tap on the button, which goes before it hears that the finger was lifted", async () => {
    await visit();
    const pressed = () => document.querySelectorAll("[data-class*='opacity-70']").length;
    await act(async () => pressables["Show controls"]!.onPressIn());
    assert.equal(pressed(), 1);
    await act(async () => pressables["Show controls"]!.onPress());
    assert.deepEqual([shown(), pressed()], [open, 0]);
  });

  it("is the one that the list calls open, which also comes from the menu and takes the place of the controls", async () => {
    for (const [opens, name] of [["v2", "Version 2, Mei Tanaka, 2 hours ago"], [undefined, "Version 4, You, 2 hours ago"]] as const) {
      await act(async () => root.render(null));
      [card, did] = [opens, []];
      await visit();
      await press("Show controls");
      await press("Versions");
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
      assert.deepEqual([page(), webView.made, tag(), text().includes(words)], ["v3", made, "Official · v3", true]);
      // Once is enough.
      await press("Show controls");
      await touch();
      assert.ok(!text().includes(words));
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
      assert.deepEqual([covered(), shown(), page(), webView.made, text().includes("Couldn’t")], [true, [], "v3", made, false]);
      await act(async () => { resolve(); await settled(); });
      if (why) assert.deepEqual([covered(), shown(), page(), webView.made, text().includes("Couldn’t open version 2")], [false, bare, "v3", made, true]);
      else {
        assert.deepEqual([covered(), page()], [true, "v2"]);
        await comes();
        assert.deepEqual([covered(), tag()], [false, "Older · v2"]);
      }
      // Who leaves meanwhile hears nothing of the answer.
      const late = Promise.withResolvers<void>();
      slow = late.promise;
      await press(`${tag()}. Versions`);
      await choose("Version 1");
      did = [];
      await act(async () => root.render(null));
      await act(async () => { late.resolve(); await settled(); });
      assert.deepEqual([did, text()], [[], ""]);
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
    assert.match(text(), /This page isn’t here/);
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
      assert.doesNotMatch(text(), needs);
      await comes();
      assert.deepEqual([needs.test(text()), done()], [name !== "comments", []], name);
      await press("Show controls");
      assert.doesNotMatch(text(), needs);
      await touch();
      assert.doesNotMatch(text(), needs);
      await press("Show controls");
      await press("Open in browser");
      assert.deepEqual(done(), ["browser https://team.example.test/s/a?version=v3"]);
    }
  });

  it("is named with a way to the browser if it is a document without pages, and has its versions", async () => {
    [kind, uses] = ["document", { v3: ["downloads"] }];
    await draw();
    assert.equal(document.querySelector("iframe"), null);
    assert.match(text(), /Title of aThis file can’t be shown hereOpen in browser/);
    assert.deepEqual(done(), []);
    await press("Open in browser");
    assert.deepEqual(done(), ["browser https://team.example.test/s/a?version=v3"]);
    await press("Official · v3. Versions");
    await choose("Version 2");
    await comes();
    assert.deepEqual([page(), /can’t be shown/.test(text())], ["v2", false]);
  });

  it("can be a document without pages after a dark page, and after another one without", async () => {
    [kind, uses] = ["document", { v2: ["downloads"], v1: ["downloads"] }];
    await draw();
    await comes("#0b1020");
    assert.equal(bars.clock, "light");
    await press("Official · v3. Versions");
    await choose("Version 2");
    assert.deepEqual([tag(), bars.clock, /can’t be shown/.test(text())], ["Older · v2", "dark", true]);
    await press("Older · v2. Versions");
    await choose("Version 1");
    assert.deepEqual([tag(), /can’t be shown/.test(text())], ["Older · v1", true]);
  });

  it("is what the person shares and opens in the browser, and the plain link is for the newest", async () => {
    const both = [version(4, { current: true, official: true })];
    for (const [opens, all, link] of [[undefined, four, ""], ["v4", four, ""], ["v3", four, "?version=v3"], ["v2", four, "?version=v2"], ["v4", both, "?version=v4"], ["v3", "problem", "?version=v3"], [undefined, "problem", ""]] as const) {
      [card, versions, did] = [opens, all as Version[], []];
      await visit();
      await press("Show controls");
      await press("Share");
      await press("Show controls");
      await press("Open in browser");
      assert.deepEqual(done(), [`share Title of a https://team.example.test/s/a${link}`, `browser https://team.example.test/s/a${link}`]);
      await act(async () => root.render(null));
    }
  });

  it("can be looked up again after there was no answer, and an answer is not lost to a later error", async () => {
    versions = "unreachable";
    await visit();
    await press("Show controls");
    await press("Versions");
    assert.match(text(), /Team can’t be reached/);
    versions = "problem";
    await press("Try again");
    assert.match(text(), /The versions didn’t load/);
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
      await press("Show controls");
      assert.equal(document.querySelector("nav h3, [role=menu] h3, h3")?.textContent, line);
      await act(async () => root.render(null));
    }
  });
});

/** The page asks for something after a tap. Gives the status of the app's answer, or nothing without one. */
async function framed() {
  uses.v3 = ["db"];
  await draw();
  await act(async () => webView.told.onLoad!({} as never));
  let nonce = "", id = 0, save = 0;
  const heard = () => { let last; new Function("artifactPage", webView.scripts.at(-1)!)((said: unknown) => { last = said; }); return last! as { id?: number; status?: number; start: { nonce: string } }; };
  ({ nonce } = heard().start);
  const says = (message: object) => act(async () => { webView.told.onMessage!({ nativeEvent: { data: JSON.stringify({ nonce, id: ++id, ...message }) } } as never); await settled(); });
  await says({ op: "shown" });
  await act(settled);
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
    const screen = (state: string) => Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
    /** What the person opens between their yes and the end of the file. The app does not hear when the system's sheet and browser are closed. */
    for (const [opens, closes] of [
      [() => press("Official · v3. Versions"), () => press("Close")], [() => controls("Comments, 2 unread"), () => press("Close")], [() => press("Show controls, 2 unread"), touch],
      [() => controls("Share")], [() => wants({ op: "link", address: "https://news.example.test/" })], [async () => { screen("hidden"); }],
    ] as const) {
      [kept, dropped] = [0, 0];
      await begin();
      await opens();
      assert.deepEqual([await end(), kept, dropped], [undefined, 0, 1]);
      screen("visible");
      // The message waits until the person can see it.
      if (closes) assert.ok(!said());
      await closes?.();
      assert.ok(said());
      await begin();
      assert.deepEqual([await end(), kept, dropped], [200, 1, 1]);
    }
  });

  it("lets nothing of the page open while it is under way", async () => {
    discussion = sampleComments();
    const wants = await framed(), compose = { op: "compose", file: "index.html" };
    await wants({ ...file, size: 3 });
    await press("Save");
    assert.equal(await wants(compose), undefined);
    assert.equal(await wants({ op: "part", at: 0, data: "YWJj" }), 200);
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
      await press("Show controls");
      await press("Versions");
      assert.deepEqual([did, Boolean(named("Try again"))], [["versions"], true]);
      await press("Close");
      versions = after;
      await press("Show controls");
      await press("Versions");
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

describe("the comments of an artifact", () => {
  const sheet = () => document.querySelector("[role=dialog]")?.textContent;
  /** The page, and what the server says about its comments. */
  const visitAll = async () => { await visit(); await act(settled); };
  const buttons = () => [...document.querySelectorAll("button, [role=button]")].map(each => each.getAttribute("aria-label")).filter(name => /unread|Comments|controls/.test(name ?? ""));

  it("are said by a number on the button, and open from the controls, which go", async () => {
    discussion = sampleComments();
    await visitAll();
    assert.deepEqual([buttons(), named("Show controls, 2 unread")!.textContent], [["Show controls, 2 unread"], "2"]);
    await press("Show controls, 2 unread");
    assert.deepEqual([buttons(), named("Comments, 2 unread")!.textContent], [["Comments, 2 unread"], "2"]);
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

  it("have no number if nothing is unread, and one with a plus if the server left some out", async () => {
    const nothing = { since: 1, snapshotAt: 2, hasMore: false, messages: [], initialized: true };
    discussion = { ...sampleComments(), unread: async () => nothing };
    await visitAll();
    await press("Show controls");
    assert.deepEqual([buttons(), named("Comments")!.textContent], [["Comments"], ""]);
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

describe("a copy that the phone keeps", () => {
  let copy: Copy | undefined, making: number | undefined, answer: (is: Awaited<ReturnType<Data["copies"]["keep"]>>) => Promise<void>, fails: boolean;
  const heard = new Set<() => void>(), tell = () => { turn++; for (const each of heard) each(); }, told = () => act(async () => { tell(); await settled(); });
  let turn = 0;
  const of = (version: string, number?: number): Copy => ({ account: team.id, name: `copy of ${version}`, slug: "a", title: "Title of a", kind: "folder", version, number, uses: [], person: "alex", size: 10, keptAt: 0 });
  const off = (name: string) => (named(name) as HTMLButtonElement | undefined)?.disabled, text = () => document.body.textContent!, wait = (time: number) => act(async () => { await new Promise(done => setTimeout(done, time)); });
  const menu = async () => { await visit(); await press("Show controls"); };
  beforeEach(() => {
    [copy, making, fails, kind] = [undefined, undefined, false, "folder"];
    world = { copies: {
      subscribe: listener => { heard.add(listener); return () => { heard.delete(listener); }; }, turn: () => turn, find: async () => copy, all: async () => copy ? [copy] : [], count: () => Number(copy !== undefined), used: () => 616 * 1024 ** 2, outdated: () => false, making: () => making,
      open: ({ name }) => ({ folder: name, server: team.baseUrl, path: "/index.html", kept: "{}" }),
      keep: (_, { slug, number }, version) => { did.push(`keep ${slug} ${version} ${number}`); making = 0; tell(); return new Promise(done => { answer = async is => { making = undefined; if (is.ok) copy = of(version!, number); done(is); tell(); await settled(); }; }); },
      stop: () => { did.push("stop"); }, remove({ version }) { if (fails) throw new Error("The phone cannot do it"); did.push(`remove ${version}`); copy = undefined; tell(); },
    } };
  });
  /** The server is away, and the phone has version 4. */
  const without = async () => { copy = of("v4", 4); refused = { v3: "unreachable" }; await visit(); };

  it("comes with a tap, says how far it is only if that takes a while, and can be stopped", async () => {
    await menu();
    await press("Keep offline");
    assert.deepEqual([done(), text().includes("Keeping offline…")], [["keep a v3 3"], false]);
    making = 2_340_000;
    await told();
    await wait(520);
    assert.match(text(), /Keeping offline… 2.2 MB/);
    await press("Cancel");
    assert.equal(done().at(-1), "stop");
    await act(() => answer({ ok: false, reason: "stopped" }));
    assert.doesNotMatch(text(), /offline/i);
    await press("Show controls");
    await press("Keep offline");
    await act(() => answer({ ok: true }));
    assert.match(text(), /Kept offline/);
  });

  it("says why there is none, and offers one of a document only if that has pages", async () => {
    for (const [reason, says] of [["room", /No room for this copyYour copies take 616 MB of 1 GB\. Remove some, or free up space on this phone\./], ["problem", /Couldn’t keep this offline/]] as const) {
      await menu();
      await press("Keep offline");
      await act(() => answer({ ok: false, reason }));
      assert.match(text(), says);
      await act(async () => root.unmount());
      root = createRoot(document.querySelector("main")!);
    }
    kind = "document";
    await menu();
    assert.ok(named("Keep offline"));
    await act(async () => root.unmount());
    root = createRoot(document.querySelector("main")!);
    uses = { v3: ["downloads"] };
    await menu();
    assert.deepEqual([named("Keep offline"), named("Versions") !== undefined], [undefined, true]);
  });

  it("goes with a tap, and is back with another", async () => {
    copy = of("v3", 3);
    await menu();
    await press("Remove offline copy");
    assert.match(text(), /Copy removed/);
    await press("Undo");
    await act(() => answer({ ok: true }));
    assert.deepEqual([done(), /Kept offline/.test(text())], [["remove v3", "keep a v3 3"], true]);
    fails = true;
    await press("Show controls");
    await press("Remove offline copy");
    assert.match(text(), /Couldn’t remove the copy/);
  });

  it("of an earlier version is named where the newer one can take its place", async () => {
    copy = of("v2", 2);
    await menu();
    assert.deepEqual([named("Remove offline copy"), /Your copy is v2/.test(text())], [undefined, true]);
  });

  it("opens without the server and says so, and what needs the server is there but not now", async () => {
    await without();
    assert.match(text(), /Offline · v4/);
    assert.equal(webView.told.source && "uri" in webView.told.source && /^reslope-copy:/.test(webView.told.source.uri!), true);
    await press("Show controls");
    assert.deepEqual(["Comments, not available offline", "Share, not available offline", "Versions", "Open in browser", "Remove offline copy", "Back"].map(off), [true, true, true, true, false, false]);
    assert.equal(document.querySelector("[aria-label^='Offline']"), null);
  });

  it("goes only after a question while nothing could bring it back", async () => {
    await without();
    await press("Show controls");
    await press("Remove offline copy");
    assert.deepEqual([done(), /You need a connection to open this artifact again/.test(text())], [[], true]);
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
    assert.match(text(), /Offline · v2.*(There’s a newer version|can be reached again)/);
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
