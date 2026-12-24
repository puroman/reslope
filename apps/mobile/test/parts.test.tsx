import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Alert as NativeAlert } from "react-native";
import * as iosAlert from "../src/parts/alert.tsx";
import * as androidAlert from "../src/parts/alert.android.tsx";
import * as iosGroups from "../src/parts/groups.tsx";
import * as androidGroups from "../src/parts/groups.android.tsx";

let root: Root;
const draw = (element: ReactElement) => act(async () => root.render(element));
const press = (element: Element | undefined) => act(async () => (element as HTMLElement).click());
const buttons = () => [...document.querySelectorAll("button")];

beforeEach(() => { root = createRoot(document.body.appendChild(document.createElement("main"))); });
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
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
  });
}

describe("alert", () => {
  const calls: string[] = [];
  const props = (name: string) => ({
    title: `Sign out of ${name}?`, message: "Copies go.", action: "Sign out", danger: true,
    onAction: () => { calls.push(`${name} out`); }, onCancel: () => { calls.push(`${name} cancel`); },
  });
  const asked: Parameters<typeof NativeAlert.alert>[] = [];
  const answer = (alert: number, button: number) => asked[alert]![2]![button]!.onPress!();
  beforeEach(() => {
    calls.length = asked.length = 0;
    NativeAlert.alert = (title, message, choices) => { asked.push([title, message, choices]); };
  });

  it("asks an iPhone once, with Cancel first and the action marked as one that takes away", async () => {
    await draw(<iosAlert.Alert {...props("Team")} />);
    await draw(<iosAlert.Alert {...props("Team")} />);
    assert.equal(asked.length, 1);
    const [title, message, choices] = asked[0]!;
    assert.deepEqual([title, message], ["Sign out of Team?", "Copies go."]);
    assert.deepEqual(choices!.map(({ text, style }) => [text, style]), [["Cancel", "cancel"], ["Sign out", "destructive"]]);
    answer(0, 0);
    answer(0, 1);
    assert.deepEqual(calls, ["Team cancel", "Team out"]);
  });

  it("asks an iPhone again when another one takes its place, and drops the answer to an old one", async () => {
    await draw(<iosAlert.Alert {...props("Team")} />);
    await draw(<iosAlert.Alert {...props("Studio")} />);
    assert.deepEqual(asked.map(([title]) => title), ["Sign out of Team?", "Sign out of Studio?"]);
    answer(0, 1);
    assert.deepEqual(calls, []);
    answer(1, 1);
    assert.deepEqual(calls, ["Studio out"]);
    await draw(<p>Another screen</p>);
    answer(1, 1);
    assert.deepEqual(calls, ["Studio out"]);
  });

  it("closes Android's dialog with its screen, and takes a tap beside it for Cancel", async () => {
    await draw(<androidAlert.Alert {...props("Team")} testID="ask" />);
    const dialog = document.querySelector("[role=alertdialog][data-testid=ask]")!;
    assert.equal(dialog.textContent, "Sign out of Team?Copies go.CancelSign out");
    await press(dialog);
    for (const button of buttons()) await press(button);
    assert.deepEqual(calls, ["Team cancel", "Team cancel", "Team out"]);
    await draw(<p>Another screen</p>);
    assert.equal(document.querySelector("[role=alertdialog]"), null);
    assert.equal(calls.length, 3);
  });
});
