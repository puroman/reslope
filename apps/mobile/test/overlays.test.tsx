import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AccessibilityInfo } from "react-native";
import * as iosFloating from "../src/parts/floating.tsx";
import * as androidFloating from "../src/parts/floating.android.tsx";
import * as iosMenu from "../src/parts/menu.tsx";
import * as androidMenu from "../src/parts/menu.android.tsx";
import * as iosMessage from "../src/parts/message.tsx";
import * as androidMessage from "../src/parts/message.android.tsx";
import * as iosSheet from "../src/parts/sheet.tsx";
import * as androidSheet from "../src/parts/sheet.android.tsx";

/** What `setup.mjs` notes of Android's snackbar and sheet. */
const asked = (globalThis as unknown as { androidAsked: { message?: string; actionLabel?: string; duration?: string; end?: (result: string) => void; hidden?: boolean } }).androidAsked;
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
  iPhone: { ...iosFloating, ...iosMenu, ...iosMessage, ...iosSheet },
  Android: { ...androidFloating, ...androidMenu, ...androidMessage, ...androidSheet },
};

// The same properties have to say and do the same on both systems.
for (const [system, { Floating, Menu, Message, Sheet }] of Object.entries(systems)) {
  describe(`parts over the page on ${system}`, () => {
    it("ticks the current choice of a menu, and closes with one callback", async () => {
      await draw(<Menu label="Team" groups={[
        [{ title: "Team", subtitle: "a@example.test", on: true, onPress: call("team") }, { title: "Studio", on: false, onPress: call("studio") }],
        [{ title: "Settings", icon: "settings", onPress: call("settings") }],
      ]} />);
      const open = async () => { if (system === "Android") await press(named("Team")); };
      await open();
      const ticks = () => [...document.querySelectorAll("nav [role=switch]")].map(item => [item.textContent, item.getAttribute("aria-checked")]);
      assert.deepEqual(ticks(), [["Teama@example.test", "true"], ["Studio", "false"]]);
      await press(named("Studio"));
      if (system === "Android") assert.equal(document.querySelector("nav"), null);
      await open();
      await press(named("Settings"));
      assert.deepEqual(calls, ["studio", "settings"]);
    });

    it("gives every floating button its name and its own action", async () => {
      await draw(<Floating at="bottom" actions={[{ icon: "comments", label: "Comments, 4 unread", badge: 4, onPress: call("comments") }, { icon: "share", label: "Share", onPress: call("share") }]} />);
      await press(named("Comments, 4 unread"));
      await press(named("Share"));
      await draw(<Floating at="top" actions={[{ icon: "back", label: "Back", onPress: call("back") }]} />);
      await press(named("Back"));
      assert.deepEqual(calls, ["comments", "share", "back"]);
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
        else await press(named("Undo"));
        assert.deepEqual(calls, ["done", "undo"]);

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
