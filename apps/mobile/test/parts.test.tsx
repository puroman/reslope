import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { act, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Dimensions, Platform, Pressable } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import * as iosAlert from "../src/parts/alert.tsx";
import * as androidAlert from "../src/parts/alert.android.tsx";
import { FullPicture } from "../src/parts/full-picture.tsx";
import * as iosGroups from "../src/parts/groups.tsx";
import * as androidGroups from "../src/parts/groups.android.tsx";
import { Header } from "../src/parts/header.tsx";
import { HeldMenu } from "../src/parts/held-menu.android.tsx";
import { HeldMenu as iosHeldMenu } from "../src/parts/held-menu.tsx";
import * as iosSearch from "../src/parts/search-field.tsx";
import { SearchField } from "../src/parts/search-field.android.tsx";
import { Surface, SurfaceIcon } from "../src/parts/surface.tsx";
import * as iosSwitch from "../src/parts/switch.tsx";
import * as androidSwitch from "../src/parts/switch.android.tsx";

let root: Root;
const draw = (element: ReactElement) => act(async () => root.render(element));
const press = (element: Element | undefined) => act(async () => (element as HTMLElement).click());
const buttons = () => [...document.querySelectorAll("button")];

beforeEach(() => { root = createRoot(document.body.appendChild(document.createElement("main"))); });
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

describe("a header in the color of the page below", () => {
  const { OS } = Platform;
  afterEach(() => { Platform.OS = OS; });

  it("has glass on an iPhone that is dark over a dark page and light over a light one, whatever the phone has", async () => {
    Platform.OS = "ios";
    for (const [color, style] of [["#0a0f1e", "dark"], ["#ffffff", "light"]] as const) {
      await draw(<Header title="Plan" solid color={color} />);
      assert.equal(header.options!.headerUserInterfaceStyle, style, color);
    }
  });

  it("has no shadow on Android, which would make a white one grey", async () => {
    Platform.OS = "android";
    await draw(<Header title="Plan" solid color="#ffffff" />);
    assert.equal(header.options!.headerShadowVisible, false);
  });
});

// The same properties have to say and do the same on both systems.
for (const [system, { Group, GroupedPage }] of Object.entries({ iPhone: iosGroups, Android: androidGroups })) {
  describe(`groups on ${system}`, () => {
    it("shows titles, values and the footer, and makes a button only of a row that does something", async () => {
      let pressed = 0;
      await draw(<GroupedPage top={<p>Above</p>}>
        <Group title="Servers" footer="Below" rows={[
          { title: "Team", subtitle: "alex@example.test", opens: "screen", onPress: () => { pressed++; } },
          { title: "Address", value: "team.example.test" },
        ]} />
      </GroupedPage>);
      const text = document.body.textContent!;
      for (const part of ["Above", "Servers", "Team", "alex@example.test", "Address", "team.example.test", "Below"]) assert.ok(text.includes(part), part);
      assert.equal(buttons().length, 1);
      await press(buttons()[0]);
      assert.equal(pressed, 1);
    });

    it("keeps rows with the same title apart", async () => {
      const pressed: string[] = [];
      await draw(<GroupedPage><Group rows={["a", "b"].map(id => ({ id, title: "Team", subtitle: `${id}@example.test`, onPress: () => pressed.push(id) }))} /></GroupedPage>);
      for (const button of buttons()) await press(button);
      assert.deepEqual(pressed, ["a", "b"]);
    });

    it("makes one switch of a row, with its name and state", async () => {
      for (const on of [true, false]) {
        const changes: boolean[] = [];
        await draw(<GroupedPage><Group rows={[{ title: "Allow", on, onChange: next => changes.push(next) }]} /></GroupedPage>);
        const [row, ...others] = buttons();
        assert.deepEqual([others.length, row!.getAttribute("role"), row!.getAttribute("aria-checked"), row!.textContent], [0, "switch", String(on), "Allow"]);
        await press(row);
        assert.deepEqual(changes, [!on]);
      }
    });

    // The iPhone's own row for a choice cuts the title off with large text, so there it is a menu under a row of ours.
    for (const scale of [1, 3]) it(`lets a person choose one of several in the row's own menu, with text ${scale} times as large`, async t => {
      const screen = Dimensions.get("window"), { fontScale } = screen;
      t.after(() => { screen.fontScale = fontScale; });
      screen.fontScale = scale;
      const chosen: number[] = [];
      await draw(<GroupedPage><Group rows={[{ title: "Layout", options: ["Large", "Two"], chosen: 0, onChoose: index => chosen.push(index) }]} /></GroupedPage>);
      assert.match(document.body.textContent!, /Layout.*Large/);
      if (system === "iPhone") assert.equal(document.querySelectorAll("nav").length, scale === 1 ? 0 : 1);
      // On Android the menu opens first.
      if (system === "Android") await press(buttons()[0]);
      const options = buttons().filter(each => each.hasAttribute("aria-checked"));
      assert.deepEqual(options.map(each => [each.textContent, each.getAttribute("aria-checked")]), [["Large", "true"], ["Two", "false"]]);
      await press(options[1]);
      assert.deepEqual(chosen, [1]);
    });

    it("shows a second line in place of the chosen one, and keeps choices with the same name apart", async () => {
      const chosen: number[] = [];
      await draw(<GroupedPage><Group rows={[{ title: "Team", subtitle: "alex@example.test", options: ["Team", "Team"], chosen: 0, onChoose: index => chosen.push(index) }]} /></GroupedPage>);
      assert.match(document.body.textContent!, /^Teamalex@example\.test/);
      if (system === "Android") await press(buttons()[0]);
      const options = buttons().filter(each => each.hasAttribute("aria-checked"));
      assert.deepEqual(options.map(each => each.getAttribute("aria-checked")), ["true", "false"]);
      await press(options[1]);
      assert.deepEqual(chosen, [1]);
    });
  });
}

it("tells TalkBack which rows are buttons, and that a group's title is a heading", async () => {
  await draw(<androidGroups.GroupedPage><androidGroups.Group title="Servers" footer="Below" rows={[
    { title: "Team", hint: "Opens the server", onPress: () => {} },
    { title: "Layout", options: ["Large", "Two"], chosen: 0, onChoose: () => {} },
    { title: "Sign out", kind: "danger", onPress: () => {} },
    { title: "Allow", on: true, onChange: () => {} },
    { title: "Address", value: "team.example.test" },
  ]} /></androidGroups.GroupedPage>);
  const named = (role: string) => [...document.querySelectorAll(`[role=${role}]`)].map(each => each.getAttribute("aria-label") ?? each.textContent);
  assert.deepEqual([named("heading"), named("button"), named("switch")], [["Servers"], ["Team, Opens the server", "LayoutLarge", "Sign out"], ["Allow"]]);
});

it("draws Android's menu of a card only when somebody opens it, by the dots or by holding the card", async () => {
  const calls: string[] = [];
  await draw(<HeldMenu address="https://team.example.test/s/a" dots onPress={() => calls.push("open")} items={[{ id: "pin", title: "Pin", icon: "pin" }]} onItem={id => calls.push(id)}><Pressable accessibilityLabel="Card" /></HeldMenu>);
  assert.equal(document.querySelector("nav"), null);
  await press(document.querySelector("[aria-label=Card]")!);
  await press([...document.querySelectorAll("[tabindex]")].at(-1));
  assert.equal(document.querySelectorAll("nav").length, 1);
  await press(buttons()[0]);
  assert.deepEqual([calls, document.querySelector("nav")], [["open", "pin"], null]);
  const card = document.querySelector("[aria-label=Card]")!, mouse = (type: string) => card.dispatchEvent(new window.MouseEvent(type, { bubbles: true, button: 0, buttons: 1 }));
  await act(async () => { mouse("mousedown"); await new Promise(done => setTimeout(done, 600)); });
  assert.equal(document.querySelectorAll("nav").length, 1);
  await act(async () => { mouse("mouseup"); });
  assert.deepEqual(calls, ["open", "pin"]);
});

it("opens the menu on Android also with a button that has a name", async () => {
  const calls: string[] = [];
  await draw(<HeldMenu address="https://team.example.test/s/a" button="Message actions" items={[{ id: "delete", title: "Delete", icon: "delete", danger: true }]} onItem={id => calls.push(id)}><Pressable accessibilityLabel="Comment" /></HeldMenu>);
  await press(document.querySelector("[aria-label=Comment]")!);
  assert.equal(document.querySelector("nav"), null);
  await press(document.querySelector("[aria-label='Message actions']")!);
  await press([...document.querySelectorAll("nav button")].at(-1));
  assert.deepEqual([calls, document.querySelector("nav")], [["delete"], null]);
});

it("puts short signs and a button beside each other above the items, and says which are chosen", async () => {
  const calls: string[] = [], signs = [...["👍", "❤️", "🎉", "👀"].map(id => ({ id, title: id, on: id === "🎉" })), { id: "all", title: "More emoji", icon: "emoji" } as const], items = [{ id: "edit", title: "Edit", icon: "edit" } as const];
  const names = () => [...document.querySelectorAll("nav button")].map(each => `${each.getAttribute("aria-label") ?? each.textContent}${each.getAttribute("aria-checked") === "true" ? " chosen" : ""}`);
  for (const Held of [HeldMenu, iosHeldMenu]) {
    for (const [given, wanted] of [[items, ["👍", "❤️", "🎉 chosen", "👀", "More emoji", "Edit"]], [[], ["👍", "❤️", "🎉 chosen", "👀", "More emoji"]]] as const) {
      await draw(<Held address="https://team.example.test/s/a" button="Message actions" signs={signs} items={[...given]} onItem={id => calls.push(id)}><Pressable accessibilityLabel="Comment" /></Held>);
      if (Held === HeldMenu) await press(document.querySelector("[aria-label='Message actions']")!);
      assert.deepEqual(names(), wanted);
      // Only what can be chosen is a switch.
      assert.deepEqual([3, 4].map(at => document.querySelectorAll("nav button")[at]!.hasAttribute("aria-checked")), [true, false]);
      if (Held === HeldMenu) assert.equal(document.querySelectorAll("nav button")[4]!.getAttribute("role"), "button");
      for (const [at, id] of [[3, "👀"], [4, "all"]] as const) {
        if (!document.querySelector("nav button")) await press(document.querySelector("[aria-label='Message actions']")!);
        await press([...document.querySelectorAll("nav button")][at]);
        assert.equal(calls.pop(), id);
      }
    }
  }
  // Touch and hold on an iPhone has the same.
  assert.deepEqual(Object.keys((globalThis as unknown as { cardMenus: Record<string, object> }).cardMenus.Comment!), ["👍", "❤️", "🎉", "👀", "More emoji"]);
});

for (const [system, { SwitchCard }] of Object.entries({ iPhone: iosSwitch, Android: androidSwitch })) {
  it(`makes one switch of a card with two lines on ${system}`, async () => {
    const changes: boolean[] = [];
    await draw(<SwitchCard title="Allow" subtitle="For all" on={false} onChange={on => changes.push(on)} />);
    const [card, ...others] = buttons();
    assert.deepEqual([others.length, card!.getAttribute("role"), card!.getAttribute("aria-checked"), card!.textContent], [0, "switch", "false", "AllowFor all"]);
    await press(card);
    assert.deepEqual(changes, [true]);
  });
}

for (const [system, { Alert }] of Object.entries({ iPhone: iosAlert, Android: androidAlert })) {
  describe(`alert on ${system}`, () => {
    const calls: string[] = [];
    let setOpen: (open: boolean) => void;
    const dialog = () => document.querySelector("[role=alertdialog]");
    function Ask() {
      const [open, set] = useState(true);
      setOpen = set;
      const answer = (kind: string) => () => { calls.push(kind); set(false); };
      return <Alert open={open} title="Sign out of Team?" message="Copies go." action="Sign out" danger onAction={answer("out")} onCancel={answer("cancel")} />;
    }
    beforeEach(async () => { calls.length = 0; await draw(<Ask />); });

    it("has Cancel first, and closes with exactly one callback for an answer", async () => {
      assert.equal(dialog()!.textContent, "Sign out of Team?Copies go.CancelSign out");
      await press(buttons()[0]);
      assert.equal(dialog(), null);
      assert.deepEqual(calls, ["cancel"]);
      await act(async () => setOpen(true));
      await press(buttons()[1]);
      assert.equal(dialog(), null);
      assert.deepEqual(calls, ["cancel", "out"]);
    });

    it("calls nothing when code or its screen closes it", async () => {
      await act(async () => setOpen(false));
      assert.equal(dialog(), null);
      await act(async () => setOpen(true));
      await draw(<p>Another screen</p>);
      assert.equal(dialog(), null);
      assert.deepEqual(calls, []);
    });

    if (system === "Android") it("takes a tap beside it for Cancel", async () => {
      await press(document.querySelector("[role=alertdialog]")!);
      assert.deepEqual(calls, ["cancel"]);
    });
  });
}

it("has Android's search field only while the person searches, with the system's way back", async () => {
  const calls: string[] = [], note = (what: string) => (text?: unknown) => { calls.push(typeof text === "string" ? what + text : what); };
  const field = (open: boolean, text: string) => draw(<SearchField name="Team" open={open} text={text} onOpen={note("open")} onText={note("text ")} onSend={note("send")} onClose={note("close")}><p>Page</p></SearchField>);
  await field(false, "");
  const page = document.querySelector("p");
  assert.deepEqual([document.querySelector("input"), wayBack.length], [null, 0]);
  await field(true, "word");
  assert.deepEqual([document.querySelector("input")!.value, document.querySelector("p") === page, wayBack.at(-1)!()], ["word", true, true]);
  for (const name of ["Clear", "Back"]) await press(document.querySelector(`[aria-label=${name}]`)!);
  assert.deepEqual(calls, ["close", "text ", "close"]);
  assert.equal(document.activeElement, document.querySelector("input"));
  await field(false, "");
  assert.equal(wayBack.length, 0);
});

it("leaves the page the space that the search field does not take", async () => {
  const Space = () => { const { top, bottom } = useSafeAreaInsets(); return <p>{`${top} ${bottom}`}</p>; };
  const nothing = () => {}, seen: string[] = [];
  for (const [Field, open] of [[iosSearch.SearchField, false], [SearchField, false], [SearchField, true]] as const) {
    await draw(<SafeAreaInsetsContext.Provider value={{ top: 60, right: 0, bottom: 30, left: 0 }}>
      <Field name="Team" open={open} text="word" onOpen={nothing} onText={nothing} onSend={nothing} onClose={nothing}><Space /></Field>
    </SafeAreaInsetsContext.Provider>);
    const look = () => seen.push(document.querySelector("p")!.textContent);
    look();
    const height = 300, screen = Dimensions.get("window").height;
    await act(async () => (keyboard.keyboardWillChangeFrame ?? keyboard.keyboardDidShow)!({ endCoordinates: { height, screenY: screen - height } }));
    look();
    // An iPhone's keyboard keeps its height when it goes.
    await act(async () => (keyboard.keyboardWillChangeFrame ?? keyboard.keyboardDidHide)!({ endCoordinates: { height, screenY: screen } }));
    look();
  }
  // An iPhone's message comes to lie over the field, and Android's list begins below it.
  assert.deepEqual(seen, ["60 86", "60 356", "60 86", "60 30", "60 30", "60 30", "0 30", "0 330", "0 30"]);
});

it("draws glass and its icon whole on an iPhone, also by the clock and the lower edge", async () => {
  await draw(<><Surface /><SurfaceIcon icon="back" /></>);
  assert.deepEqual([...document.querySelectorAll<HTMLElement>("[data-ignores]")].map(each => each.dataset.ignores), ["all", "all"]);
});

describe("a full picture", () => {
  it("fills the height of a turned phone, clear of the notch", async () => {
    const whole = viewSize;
    viewSize = { width: 852, height: 393 };
    try {
      for (const [size, sizes] of [[{ width: 1, height: 1 }, ["393px", "393px"]], [{ width: 4, height: 1 }, ["734px", "183.5px"]]] as const) {
        await draw(<SafeAreaInsetsContext.Provider value={{ top: 0, right: 59, bottom: 21, left: 59 }}><FullPicture address="data:," label="Turned" size={size} onClose={() => {}} /></SafeAreaInsetsContext.Provider>);
        const { width, height } = (document.querySelector("[aria-label=Turned]")!.firstElementChild as HTMLElement).style;
        assert.deepEqual([width, height], sizes);
        let close = document.querySelector<HTMLElement>("[aria-label=Close]")!;
        while (!close.style.right) close = close.parentElement!;
        assert.equal(close.style.right, "59px");
        await draw(<p />);
      }
    } finally { viewSize = whole; }
  });

  it("begins between the clock and the system's buttons, in the middle", async () => {
    for (const [top, bottom, sizes] of [[0, 0, ["200px", "800px"]], [24, 48, ["176px", "704px"]], [59, 34, ["170.5px", "682px"]]] as const) {
      await draw(<SafeAreaInsetsContext.Provider value={{ top, right: 0, bottom, left: 0 }}><FullPicture address="data:," label="Tall" size={{ width: 1, height: 4 }} onClose={() => {}} /></SafeAreaInsetsContext.Provider>);
      const { width, height } = (document.querySelector("[aria-label=Tall]")!.firstElementChild as HTMLElement).style;
      assert.deepEqual([width, height], sizes);
      await draw(<p />);
    }
  });

  for (const [system, dark, icons] of [["ios", false, "default"], ["ios", true, "default"], ["android", false, "dark-content"], ["android", true, "light-content"]] as const) {
    it(`has a clock for its own background until it closes, on ${system} in ${dark ? "dark" : "light"} mode`, async t => {
      const was = Platform.OS;
      t.after(() => { Platform.OS = was; theme.dark = false; });
      [Platform.OS, theme.dark] = [system, dark];
      await draw(<FullPicture address="data:," label="Picture" size={{ width: 4, height: 3 }} onClose={() => {}} />);
      assert.equal(bars.picture, icons);
      await draw(<p />);
      assert.equal("picture" in bars, false);
    });
  }
});
