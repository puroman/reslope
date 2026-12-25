import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Animated, PanResponder, Platform } from "react-native";
import { DataProvider, type Artifact, type Data, type Place, type Unopened } from "../src/data.ts";
import { dropPins, pinsOf } from "../src/pins.ts";
import { sampleData, team } from "../src/samples/data.ts";
import { ArtifactPage } from "../src/screens/artifact.tsx";

const system = Platform.OS;
const settled = () => new Promise(done => setTimeout(done, 5));
const artifact: Artifact = { slug: "a", title: "Title of a", kind: "single", own: true, updatedAt: 0, official: true, pinned: false, page: "/s/a?version=v3" };
/** What the page did: where it led, what it shared, what the server was asked. */
let did: string[], root: Root, opened: Artifact[], place: Place, world: Partial<Data>, moves: { mock: { calls: { arguments: Parameters<typeof PanResponder.create> }[] }; restore: () => void } & object;

function Page() {
  return (
    <DataProvider value={{ ...sampleData, allowsHttp: false, setAllowsHttp() {}, openLibrary() {},
      previewAddress: async () => ({ ok: true, address: { url: "https://team.example.test/api/preview/a~key/", versionId: "v3", binding: "b", expiresAt: Date.now() + 1_800_000 } }),
      recents: () => ({ opened, words: [] }), controlsPlace: place, setControlsPlace: next => { place = next; root.render(<Page />); },
      share: (...link) => { did.push(`share ${link.join(" ")}`); }, openInBrowser: (base, page) => { did.push(`browser ${base}${page}`); }, ...world }}>
      <ArtifactPage library={team} slug="a" title="Title of a" version="v3" onBack={() => {}} onLeave={() => { did.push("leave"); }} />
    </DataProvider>
  );
}
const draw = () => act(async () => { root.render(<Page />); await settled(); });
const named = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=button]")].find(each => (each.getAttribute("aria-label") ?? each.textContent) === name);
const press = (name: string) => act(async () => { named(name)!.click(); await settled(); });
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
  [did, opened, place, world] = [[], [artifact], { side: "right", height: 0 }, {}];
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

describe("the controls of an artifact", () => {
  it("are one button until the person taps it, and none before the page is there", async () => {
    await draw();
    assert.deepEqual(shown(), []);
    await comes();
    assert.deepEqual(shown(), bare);
    await press("Show controls");
    assert.deepEqual(shown(), open);
    await press("Back");
    assert.deepEqual(did, ["leave"]);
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
    assert.deepEqual([did, shown()], [["share Title of a https://team.example.test/s/a?version=v3"], bare]);
  });

  it("open its page in the browser", async () => {
    await visit();
    await press("Show controls");
    await press("Open in browser");
    assert.deepEqual([did, shown()], [["browser https://team.example.test/s/a?version=v3"], bare]);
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
    assert.deepEqual(did, ["pin a", "pin a", "unpin a"]);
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
    assert.deepEqual([shown(), did, wayBack.length], [bare, [], 0]);
    await press("Show controls");
    await act(async () => voiceOverBack!());
    assert.deepEqual([shown(), did], [bare, []]);
    await act(async () => voiceOverBack!());
    assert.deepEqual(did, ["leave"]);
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
  const at = () => { let box = named("Show controls")!; while (!box.style.left) box = box.parentElement!; return [box.style.left, box.style.top].map(Number.parseFloat); };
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
