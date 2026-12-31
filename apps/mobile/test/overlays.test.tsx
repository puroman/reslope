import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AccessibilityInfo, Dimensions, PanResponder } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import * as iosMenu from "../src/parts/menu.tsx";
import * as androidMenu from "../src/parts/menu.android.tsx";
import * as iosMessage from "../src/parts/message.tsx";
import * as androidMessage from "../src/parts/message.android.tsx";
import { headerMenu } from "../src/parts/header-menu.android.tsx";
import { Behind } from "../src/parts/contrast.ts";
import * as iosSheet from "../src/parts/sheet.tsx";
import * as androidSheet from "../src/parts/sheet.android.tsx";

/** What `setup.mjs` notes of Android's snackbar and sheet. */
const asked = (globalThis as unknown as { androidAsked: { message?: string; actionLabel?: string; duration?: string; end?: (result: string) => void; hidden?: boolean; sliding?: Promise<void>; undrawn?: boolean; back?: () => void; dismiss?: () => void } }).androidAsked;
let root: Root;
const draw = (element: ReactElement) => act(async () => root.render(element));
const press = (element: Element | undefined | null) => act(async () => (element as HTMLElement).click());
const named = (name: string) => [...document.querySelectorAll("button, [role=button]")].find(button =>
  [button.textContent, button.getAttribute("aria-label"), button.querySelector("[aria-label]")?.getAttribute("aria-label")].includes(name));

const calls: string[] = [];
const call = (name: string) => () => { calls.push(name); };

beforeEach(() => {
  calls.length = 0;
  for (const key of Object.keys(asked)) delete asked[key as keyof typeof asked];
  root = createRoot(document.body.appendChild(document.createElement("main")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

const systems = {
  iPhone: { ...iosMenu, ...iosMessage, ...iosSheet },
  Android: { ...androidMenu, ...androidMessage, ...androidSheet },
};

it("gives Android's menu of a header the app's own colors, titles and a menu for the tags", async () => {
  const choice = (title: string, on: boolean) => ({ title, on, onPress: call(title) });
  await draw(<>{headerMenu({ icon: "display", label: "Display", items: [choice("Grid", true), choice("List", false)], also: { title: "Filters", items: [choice("Pinned", false)], more: { title: "Tags", icon: "tag", items: [choice("report", true)] } } })}</>);
  await press(named("Display"));
  assert.match(document.querySelector("nav")!.textContent!, /Filters/);
  const fill = (name: string) => [...document.querySelectorAll("nav [role=switch]")].find(each => each.textContent === name)!.getAttribute("data-fill");
  assert.deepEqual([fill("Grid"), fill("List")], ["bg-active", "tone"]);
  await press(named("Tags"));
  assert.equal(fill("report"), "bg-active");
  await press(named("report"));
  assert.equal(document.querySelector("nav"), null, "a choice closes both menus");
  assert.deepEqual(calls, ["report"]);
});

// The same properties have to say and do the same on both systems.
for (const [system, { Menu, Message, Sheet }] of Object.entries(systems)) {
  describe(`parts over the page on ${system}`, () => {
    it("ticks the current choice of a menu, and closes with one callback", async () => {
      await draw(<Menu label="Team" groups={[
        { title: "Accounts", items: [{ title: "Team", subtitle: "a@example.test", on: true, onPress: call("team") }, { title: "Studio", on: false, onPress: call("studio") }] },
        { items: [{ title: "Settings", icon: "settings", onPress: call("settings") }] },
      ]} />);
      const open = async () => { if (system === "Android") await press(named("Team")); };
      await open();
      assert.ok(document.querySelector("nav")!.textContent!.includes("Accounts"));
      const ticks = () => [...document.querySelectorAll("nav [role=switch]")].map(item => [item.textContent, item.getAttribute("aria-checked")]);
      assert.deepEqual(ticks(), [["Teama@example.test", "true"], ["Studio", "false"]]);
      await press(named("Studio"));
      if (system === "Android") assert.equal(document.querySelector("nav"), null);
      await open();
      await press(named("Settings"));
      assert.deepEqual(calls, ["studio", "settings"]);
    });

    it("says more about a menu than its short label, and shows a person by the first letter", async () => {
      await draw(<Menu label="Team" about="Team, alex@example.test" maxWidth={200} groups={[{ items: [{ title: "Alex Morgan", subtitle: "alex@example.test", avatar: true, onPress: call("person") }] }]} />);
      if (system === "Android") await press(named("Team, alex@example.test"));
      const person = [...document.querySelectorAll("nav button")].find(each => each.textContent!.includes("Alex Morgan"))!;
      if (system === "Android") assert.match(person.textContent!, /A$|^A/);
      else assert.ok(person.querySelector("[data-icon='a.circle.fill']"));
      await press(person);
      assert.deepEqual(calls, ["person"]);
    });

    it("shows a sheet while it is open, with its title, button, content and footer", async () => {
      const sheet = (open: boolean) => (
        <Sheet open={open} onClose={call("close")} title="Comments" count={4} resizable="half" button={{ icon: "filter", label: "Filter", onPress: call("filter") }} footer={<p>Footer</p>}><p>Content</p></Sheet>
      );
      const dialog = () => document.querySelector("[role=dialog]");
      await draw(sheet(false));
      assert.equal(dialog(), null);
      await draw(sheet(true));
      for (const part of ["Comments", "4", "Content", "Footer"]) assert.ok(dialog()!.textContent!.includes(part), part);
      await press(named("Filter"));
      assert.deepEqual(calls, ["filter"]);
      if (system === "iPhone") {
        await press(named("Close"));
        assert.deepEqual(calls.splice(1), ["close"]);
      } else {
        await press(named("Make larger"));
        assert.ok(named("Make smaller"));
      }
      await draw(sheet(false));
      assert.equal(dialog(), null);
      if (system === "Android") assert.equal(asked.hidden, true, "it slides away before it goes");
      assert.deepEqual(calls, ["filter"], "code that closes it gets no callback");
    });

    it("opens a menu at the button of a sheet", async () => {
      await draw(<Sheet open onClose={call("close")} title="Comments" resizable="half" button={{ icon: "filter", label: "Filter", menu: [{ items: [{ title: "Show resolved", on: false, onPress: call("resolved") }] }] }}><p>Content</p></Sheet>);
      if (system === "Android") {
        assert.equal(document.querySelector("nav"), null);
        await press(named("Filter"));
      }
      await press(named("Show resolved"));
      assert.deepEqual(calls, ["resolved"]);
    });

    it("puts something over what it holds, which waits below", async () => {
      const over = { back: "Back to comments", onBack: call("back"), content: <p>One thread</p> };
      await draw(<Sheet open onClose={call("close")} title="Comments" count={4} resizable="half" button={{ icon: "filter", label: "Filter", onPress: call("filter") }} over={over}><p>The list</p></Sheet>);
      const shown = document.querySelector("[role=dialog]")!.textContent!;
      assert.match(shown, /One thread/);
      assert.doesNotMatch(shown, /Comments|4/);
      assert.equal(named("Filter"), undefined);
      const list = [...document.querySelectorAll("p")].find(each => each.textContent === "The list");
      assert.ok(list?.closest("[aria-hidden=true]") ?? list?.closest("[data-class*=opacity-0]"));
      await press(named("Back to comments"));
      assert.deepEqual(calls, ["back"]);
    });

    it("keeps what it holds when a footer comes and goes", async () => {
      // An iPhone's sheet took no more taps after React Native's part of it was made anew.
      const sheet = (footer?: ReactElement) => <Sheet open onClose={call("close")} title="Comments" resizable="half" footer={footer}><p>Content</p></Sheet>;
      const content = () => [...document.querySelectorAll("p")].find(each => each.textContent === "Content");
      await draw(sheet());
      const before = content();
      assert.ok(before);
      for (const footer of [<p>Footer</p>, undefined]) {
        await draw(sheet(footer));
        assert.equal(content() === before, true);
      }
    });

    it("has a button with a word for what lies over it, and can still be closed without that", async () => {
      const sheet = (button?: { label: string; onPress: () => void; busy?: boolean }) => (
        <Sheet open onClose={call("close")} title="Comments" resizable="half" over={{ back: "Back to comments", onBack: call("back"), content: <p>One thread</p>, button }}><p>The list</p></Sheet>
      );
      await draw(sheet({ label: "Resolve", onPress: call("resolve") }));
      assert.equal(named("Close"), undefined);
      await press(named("Resolve"));
      await draw(sheet({ label: "Resolve", onPress: call("again"), busy: true }));
      await press(named("Resolve"));
      assert.deepEqual(calls, ["resolve"]);
      await draw(sheet());
      assert.equal(named("Resolve"), undefined);
      if (system === "iPhone") {
        await press(named("Close"));
        assert.deepEqual(calls, ["resolve", "close"]);
      }
    });

    it("starts at the height it was given each time it opens", async () => {
      const sheet = (open: boolean) => <Sheet open={open} onClose={call("close")} title="Comments" resizable="half"><p>Content</p></Sheet>;
      const small = () => system === "Android" ? !!named("Make larger") : document.querySelector("[data-height]")!.getAttribute("data-height") !== '"large"';
      await draw(sheet(true));
      assert.ok(small());
      if (system === "Android") await press(named("Make larger"));
      else await act(async () => { document.querySelector("[data-height]")!.dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true })); });
      assert.ok(!small());
      await draw(sheet(false));
      await draw(sheet(true));
      assert.ok(small());
    });

    it("ends a message by itself, or with its action alone", async () => {
      mock.timers.enable({ apis: ["setTimeout"] });
      try {
        const spoken: string[] = [];
        AccessibilityInfo.announceForAccessibility = text => { spoken.push(text); };
        const end = async (result: string, after: number) => act(async () => { if (system === "Android") asked.end!(result); else mock.timers.tick(after); });
        await draw(<Message text="Signed in" onDone={call("done")} />);
        if (system === "Android") assert.deepEqual([asked.message, asked.duration], ["Signed in", "short"]);
        else assert.deepEqual(spoken, ["Signed in"]);
        await end("dismissed", 4_000);
        assert.deepEqual(calls, ["done"]);

        await draw(<Message key="2" text="Deleted" action={{ label: "Undo", onPress: call("undo") }} onDone={call("done")} />);
        if (system === "Android") await end("actionPerformed", 0);
        else {
          await press(named("Undo"));
          await press(named("Undo"));
          await end("", 60_000);
        }
        assert.deepEqual(calls, ["done", "undo"], "a message ends once");

        await draw(<Message text="Stays" stays onDone={call("late")} />);
        await draw(<Message text="Takes its place" onDone={call("replaced")} />);
        if (system === "Android") assert.equal(asked.message, "Takes its place");
        else assert.equal(document.querySelector("main")!.textContent, "Takes its place");
        await end("dismissed", 4_000);
        assert.deepEqual(calls.splice(2), ["replaced"]);

        await draw(<Message key="3" text="Gone with its screen" onDone={call("late")} />);
        await draw(<p>Another screen</p>);
        await end("dismissed", 60_000);
        assert.deepEqual(calls, ["done", "undo"]);
      } finally {
        mock.timers.reset();
      }
    });
  });
}

describe("Android's message", () => {
  const { Message } = androidMessage;

  it("shows a message that is there before Compose has drawn its host", async () => {
    asked.undrawn = true;
    asked.message = undefined;
    await draw(<Message text="Signed in" onDone={call("done")} />);
    assert.equal(asked.message, undefined);
    await act(() => new Promise(done => setTimeout(done, 100)));
    assert.equal(asked.message, "Signed in");
    await act(async () => asked.end!("dismissed"));
    assert.deepEqual(calls, ["done"]);
  });

  it("ends a message that Compose never draws, once", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const wait = async (times: number) => { for (; times; times--) await act(async () => { asked.undrawn = true; mock.timers.tick(50); }); };
      asked.undrawn = true;
      await draw(<Message text="Signed in" onDone={call("done")} />);
      await wait(98);
      assert.deepEqual(calls, []);
      await wait(20);
      assert.deepEqual(calls, ["done"]);
    } finally {
      mock.timers.reset();
    }
  });
});

it("ends an iPhone's footer above the line at the bottom, or right above the keyboard", async () => {
  await draw(<SafeAreaInsetsContext.Provider value={{ top: 60, right: 0, bottom: 34, left: 0 }}>
    <iosSheet.Sheet open onClose={call("close")} title="Comments" resizable="half" footer={<p>Footer</p>}><p>Content</p></iosSheet.Sheet>
  </SafeAreaInsetsContext.Provider>);
  const { height } = Dimensions.get("window"), space = () => [...document.querySelectorAll("p")].at(-1)!.parentElement!.style.paddingBottom, spaces = [space()];
  for (const screenY of [height - 300, height]) {
    await act(async () => keyboard.keyboardWillChangeFrame!({ endCoordinates: { height: 300, screenY } } as never));
    spaces.push(space());
  }
  assert.deepEqual(spaces, ["34px", "0px", "34px"]);
});

describe("Android's sheet", () => {
  const { Sheet } = androidSheet;
  const dialog = () => document.querySelector("[role=dialog]");

  it("draws a new one if it opens again while the last one slides away", async () => {
    const sheet = (open: boolean) => <Sheet open={open} onClose={call("close")} title="Versions"><p>Content</p></Sheet>;
    let gone = () => {};
    asked.sliding = new Promise(done => { gone = done; });
    await draw(sheet(true));
    const first = dialog();
    await draw(sheet(false));
    assert.equal(dialog(), first, "it is still sliding away");
    await draw(sheet(true));
    assert.ok(dialog());
    assert.notEqual(dialog(), first);
    await act(async () => gone());
    assert.ok(dialog(), "the end of the first one does not close the second");
  });

  for (const dark of [false, true]) it(`has a clock for the page, and for itself where it is behind the clock, and buttons always for itself, in ${dark ? "dark" : "light"} mode`, async () => {
    theme.dark = dark;
    const own = dark ? "light" : "dark";
    const over = (page?: string, second = false) => (
      <Behind value={page}><Sheet open onClose={call("close")} title="Comments" resizable="half"><Sheet open={second} onClose={call("close")} title="Reactions" resizable="full"><p /></Sheet></Sheet></Behind>
    );
    try {
      for (const [page, icons] of [["#ffffff", "dark"], ["#0b1020", "light"], [undefined, own]] as const) {
        await draw(over(page));
        assert.deepEqual(bars.sheet, { clock: icons, buttons: own }, `half over ${page}`);
        await press(named("Make larger"));
        assert.deepEqual(bars.sheet, { clock: own, buttons: own }, `full over ${page}`);
        await draw(over(page, true));
        const smaller = [...document.querySelectorAll("[aria-label='Make smaller']")];
        assert.equal(smaller.length, 2);
        await press(smaller[1]);
        assert.deepEqual(bars.sheet, { clock: own, buttons: own }, `over the first sheet, not over ${page}`);
        await draw(<p />);
      }
    } finally {
      theme.dark = false;
    }
  });

  it("shows no title where there is little height, so that the keyboard leaves the field of the emoji, but still says it", async t => {
    const { EmojiList } = await import("../src/screens/emoji-list.tsx"), screen = Dimensions.get("window"), { width, height } = screen;
    t.after(() => { Object.assign(screen, { width, height }); });
    // As the walk of 29 December measured them on a turned phone: the clock ends at 48 and the keyboard begins at 284, with two pixels to a point.
    const clock = 24, edge = 142;
    /** Where the field ends. Nothing is laid out here, so this adds up the rows of 48 down to it. */
    const fieldEnds = () => {
      const rows = [...dialog()!.querySelectorAll("[data-class]")].filter(each => /(^| )(min-)?h-12( |$)/.test(each.getAttribute("data-class")!) && !each.parentElement!.closest("[data-class*='h-12']"));
      const field = rows.findIndex(each => each.matches("input"));
      assert.ok(field >= 0);
      return clock + 8 + 48 * (field + 1); // `my-2` is above the field
    };
    const sheet = (more?: object) => <Sheet open onClose={call("close")} title="Choose a reaction" resizable="full" scrolls {...more}><EmojiList chosen={[]} onChoose={() => {}} /></Sheet>;
    const title = () => { const first = dialog()!.querySelector("[role=heading]")!; return [first.getAttribute("aria-label"), first.textContent]; };

    Object.assign(screen, { width: 960, height: 412 });
    await draw(sheet());
    assert.ok(fieldEnds() <= edge, `the field ends at ${fieldEnds()}`);
    assert.deepEqual(title(), ["Choose a reaction", ""]);
    // Someone types: a whole row of what is found is above the keyboard as well.
    const type = (height: number) => act(async () => keyboard[height ? "keyboardDidShow" : "keyboardDidHide"]!({ endCoordinates: { height } } as never));
    const names = () => dialog()!.querySelectorAll("[role=heading]").length - 1, handle = () => named("Make smaller") !== undefined;
    /** Where the first row of emoji ends. The name of a group takes 36: 20 for its line and 16 around it. */
    const rowEnds = () => fieldEnds() + 8 + (names() && 36) + 48;
    assert.ok(names() > 0 && handle());
    assert.ok(rowEnds() > edge);
    await type(270);
    assert.ok(named("😀"));
    assert.deepEqual([names(), handle()], [0, false]);
    assert.ok(rowEnds() <= edge, `the first row ends at ${rowEnds()}`);
    await type(0);
    assert.ok(names() > 0 && handle());
    // Its button needs the row, and then the title is in it.
    await draw(sheet({ button: { icon: "filter", label: "Filter", onPress: call("filter") } }));
    assert.deepEqual(title(), [null, "Choose a reaction"]);

    Object.assign(screen, { width: 412, height: 960 });
    await draw(sheet());
    assert.equal(fieldEnds(), 176);
    await type(270);
    assert.equal(fieldEnds(), 176);
    assert.ok(names() > 0 && handle());
    assert.deepEqual(title(), [null, "Choose a reaction"]);
  });

  it("gives an iPhone's first row of found emoji the space around the field, only while someone types on a turned phone", async t => {
    const { EmojiList } = await import("../src/screens/emoji-list.tsx"), screen = Dimensions.get("window"), { width, height } = screen;
    t.after(() => { Object.assign(screen, { width, height }); });
    // As the walk of 29 December measured them: the field had 8 above and below it, the first row went from 142 to 190, and the keyboard began at 178.
    const rowEnds = () => { const now = document.querySelector("input")!.getAttribute("data-class")!.split(" "); assert.ok(now.includes("my-2")); return 190 - (now.includes("ios:my-0") ? 16 : 0); };
    const type = (height: number) => act(async () => keyboard[height ? "keyboardDidShow" : "keyboardDidHide"]!({ endCoordinates: { height } } as never));
    for (const [size, gives] of [[{ width: 874, height: 402 }, true], [{ width: 402, height: 874 }, false]] as const) {
      Object.assign(screen, size);
      await draw(<EmojiList chosen={[]} onChoose={() => {}} />);
      assert.equal(rowEnds(), 190);
      await type(224);
      assert.equal(rowEnds() <= 178, gives);
      await type(0);
      assert.equal(rowEnds(), 190);
    }
  });

  it("goes back from what lies over it with the system's Back, and closes without that", async () => {
    const sheet = (over?: { back: string; onBack: () => void; content: ReactElement }) => <Sheet open onClose={call("close")} title="Comments" resizable="half" over={over}><p>The list</p></Sheet>;
    const back = () => act(async () => (asked.back ?? asked.dismiss)!());
    await draw(sheet({ back: "Back to comments", onBack: call("back"), content: <p>One thread</p> }));
    await back();
    await draw(sheet());
    await back();
    assert.deepEqual(calls, ["back", "close"]);
  });

  it("keeps a drag that is under way when it is drawn again", async () => {
    const create = mock.method(PanResponder, "create");
    try {
      const sheet = (name: string) => <Sheet open onClose={call(name)} title="Comments" resizable="half"><p>{name}</p></Sheet>;
      await draw(sheet("before"));
      await draw(sheet("after"));
      assert.equal(create.mock.callCount(), 1);
      const release = (dy: number) => act(async () => create.mock.calls[0]!.arguments[0].onPanResponderRelease!({} as never, { dy } as never));
      await release(-80);
      assert.ok(named("Make smaller"));
      await release(80);
      assert.ok(named("Make larger"));
      await release(80);
      assert.deepEqual(calls, ["after"]);
    } finally {
      create.mock.restore();
    }
  });
});
