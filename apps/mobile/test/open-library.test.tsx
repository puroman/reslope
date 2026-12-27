import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Platform } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { DataProvider, type Checked, type Data, type Problem } from "../src/data.ts";
import { sampleData } from "../src/samples/data.ts";
import { OpenLibrary } from "../src/screens/open-library.tsx";
import { SignInWaiting } from "../src/screens/sign-in-waiting.tsx";

let root: Root;
/** What was asked, each with the function that answers it. */
let asked: { address: string; answer: (checked: Checked) => Promise<void> }[];
let found: string[];
const checkServer: Data["checkServer"] = address => new Promise(resolve => {
  asked.push({ address, answer: checked => act(async () => resolve(checked)) });
});
const input = () => document.querySelector("input")!;
const button = () => document.querySelector<HTMLElement>('[role="button"]')!;
const setting = () => document.querySelector<HTMLElement>('[role="switch"]');
const text = () => document.body.textContent!;
const press = () => act(async () => button().click());
const type = (value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input(), value);
  input().dispatchEvent(new window.Event("input", { bubbles: true }));
});
const team = { found: { baseUrl: "https://team.example.test", allowInsecureHttp: false, name: "Team" } };

function App(props: Parameters<typeof OpenLibrary>[0]) {
  const [allowsHttp, setAllowsHttp] = useState(false);
  return <DataProvider value={{ ...sampleData, checkServer, signIn: () => assert.fail(), accounts: { libraries: [] }, openLibrary() {}, allowsHttp, setAllowsHttp }}><OpenLibrary onFound={server => found.push(server.name)} {...props} /></DataProvider>;
}
const draw = (props: Parameters<typeof OpenLibrary>[0] = {}) => act(async () => root.render(<App key={JSON.stringify(props)} {...props} />));
/** Types an address, presses Continue and answers. */
const refuse = async (problem: Problem["problem"], address = "team.example.test") => {
  await type(address);
  await press();
  await asked.at(-1)!.answer({ problem, address });
};

beforeEach(async () => {
  asked = [];
  found = [];
  announced.length = 0;
  root = createRoot(document.body.appendChild(document.createElement("main")));
  await draw();
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("asks for the server's address", () => {
  assert.equal(document.querySelector("h1, h2, [role=heading]")?.textContent, "Open your library");
  assert.match(text(), /Enter the address you use for Reslope in the browser\./);
  assert.equal(input().getAttribute("aria-label"), "Server address");
  assert.equal(button().textContent, "Continue");
});

it("keeps Continue disabled until there is an address", async () => {
  for (const empty of ["", "   "]) {
    await type(empty);
    assert.equal(button().getAttribute("aria-disabled"), "true");
    await press();
  }
  assert.equal(asked.length, 0);
  await type(" team.example.test ");
  assert.equal(button().getAttribute("aria-disabled"), null);
  await press();
  assert.equal(asked[0]!.address, "team.example.test");
});

it("starts with an address and the keyboard, if it is given one", async () => {
  await draw({ initialAddress: "team.example.test" });
  assert.equal(input().value, "team.example.test");
  assert.equal(document.activeElement, input());
  await draw({ initialAddress: "down.example.test", initialProblem: { problem: "unreachable", address: "down.example.test" } });
  assert.notEqual(document.activeElement, input());
  assert.match(text(), /No answer from down\.example\.test/);
});

it("shows that it is asking, asks once, and hands over the server it found", async () => {
  await type("team.example.test");
  // Two taps before the button is drawn again.
  await act(async () => { button().click(); button().click(); });
  assert.equal(button().textContent, "Checking…");
  assert.equal(button().getAttribute("aria-busy"), "true");
  assert.equal(button().getAttribute("aria-label"), "Checking…");
  assert.equal(button().getAttribute("aria-disabled"), "true");
  assert.ok(button().querySelector('[role="progressbar"]'));
  await press();
  assert.equal(asked.length, 1);
  await asked[0]!.answer(team);
  assert.deepEqual(found, ["Team"]);
  assert.equal(button().textContent, "Continue");
  assert.deepEqual(announced, []);
});

describe("an address that the app cannot use", () => {
  for (const [problem, title, help, store] of [
    ["invalid", "This isn’t a web address", "Enter it as your browser shows it, for example team.example.test."],
    ["unreachable", "No answer from team.example.test", "Check the address and your connection. Some servers only answer on a company network or VPN."],
    ["busy", "team.example.test is busy", "It got too many requests. Try again in a minute."],
    ["moved", "team.example.test sends you to another address", "Open it in your browser, then enter the address that the browser shows."],
    ["other", "This isn’t a Reslope server", "Something answered, but it isn’t Reslope. If Reslope lives under a path, include it: example.test/reslope."],
    ["old", "This server runs an older Reslope", "The server has to be on version 0.3.3 or newer. Ask the person who runs it to update it. Until then, use it in your browser."],
    ["new", "This app is too old for this server", "Update Reslope in Google Play. Until then, use the server in your browser.", "android"],
    ["new", "This app is too old for this server", "Update Reslope in the App Store. Until then, use the server in your browser.", "ios"],
    ["off", "Sign-in isn’t set up on this server", "The app can’t open this library until it is. Ask the person who runs the server to set up sign-in."],
  ] as [Problem["problem"], string, string, string?][]) {
    it(`says and reads aloud what is wrong: ${problem}${store ? ` on ${store}` : ""}`, async () => {
      const system = Platform.OS;
      if (store) Platform.OS = store as typeof system;
      try {
        await refuse(problem);
        assert.ok(text().includes(title + help), text());
        assert.deepEqual(announced, [`${title}. ${help}`]);
        assert.equal(input().dataset.hint, title);
        assert.match(input().dataset.class!, /border-destructive/);
        assert.equal(button().textContent, "Try again");
        assert.equal(setting(), null);
        assert.deepEqual(found, []);
      } finally { Platform.OS = system; }
    });
  }

  it("is asked again, and the same answer is read aloud again", async () => {
    await refuse("unreachable");
    await press();
    assert.match(text(), /No answer from/);
    await asked[1]!.answer({ problem: "unreachable", address: "team.example.test" });
    assert.equal(announced.length, 2);
    await press();
    await asked[2]!.answer(team);
    assert.doesNotMatch(text(), /No answer from/);
    assert.deepEqual(found, ["Team"]);
  });

  it("loses its message as soon as it is edited", async () => {
    await refuse("unreachable");
    await type("team.example.tes");
    assert.doesNotMatch(text(), /No answer from/);
    assert.equal(button().textContent, "Continue");
    assert.equal(input().dataset.hint, undefined);
    assert.doesNotMatch(input().dataset.class!, /border-destructive/);
  });
});

it("drops the answer to an address that was edited meanwhile", async () => {
  await type("old.example.test");
  await press();
  await type("team.example.test");
  assert.equal(button().textContent, "Continue");
  await press();
  await asked[0]!.answer({ problem: "old", address: "old.example.test" });
  assert.doesNotMatch(text(), /older Reslope/);
  assert.equal(button().textContent, "Checking…");
  await asked[1]!.answer(team);
  assert.deepEqual([found, announced], [["Team"], []]);
});

for (const [how, leave] of [
  ["another screen opens over it", async () => window.dispatchEvent(new window.Event("leave"))],
  ["it goes away", async () => root.render(null)],
] as [string, () => Promise<unknown>][]) {
  it(`drops the answer when ${how}`, async () => {
    for (const answer of [team, { problem: "unreachable", address: "team.example.test" }] as Checked[]) {
      await act(async () => root.render(null));
      await draw();
      await type("team.example.test");
      await press();
      await act(leave);
      await asked.at(-1)!.answer(answer);
    }
    assert.equal(asked.length, 2);
    assert.deepEqual([found, announced], [[], []]);
  });
}

it("goes on with an address without encryption only once the person allows it", async () => {
  const address = "http://team.example.test";
  await refuse("insecure", address);
  assert.match(text(), /This address isn’t encryptedAnyone on the network between this phone and the server can read your pages and your sign-in\. Use an https address if the server has one, or allow unencrypted servers\./);
  assert.match(text(), /For all servers\. Change it later in Settings\./);
  // Nothing is wrong with the address itself.
  assert.equal(input().dataset.hint, undefined);
  assert.doesNotMatch(input().dataset.class!, /border-destructive/);
  assert.equal(setting()!.getAttribute("aria-checked"), "false");
  assert.equal(button().textContent, "Continue");
  assert.equal(button().getAttribute("aria-disabled"), "true");
  await press();
  assert.equal(asked.length, 1);

  await act(async () => setting()!.click());
  assert.equal(setting()!.getAttribute("aria-checked"), "true");
  await press();
  assert.equal(asked.length, 2);
  // It changes its mind while the app asks.
  await act(async () => setting()!.click());
  assert.equal(button().getAttribute("aria-disabled"), "true");
  await asked[1]!.answer(team);
  assert.deepEqual(found, []);

  await act(async () => setting()!.click());
  await press();
  await asked[2]!.answer(team);
  assert.deepEqual(found, ["Team"]);
  assert.equal(setting(), null);
});

it("scrolls below the clock on a page without a header, not behind it", async () => {
  for (const page of [<OpenLibrary />, <SignInWaiting address="team.example.test" problem={{ ok: false, reason: "offline" }} onOpen={() => {}} onCancel={() => {}} />]) {
    await act(async () => root.render(<DataProvider value={{ ...sampleData, allowsHttp: false, setAllowsHttp() {}, openLibrary() {} }}>
      <SafeAreaInsetsContext.Provider value={{ top: 60, right: 0, bottom: 30, left: 0 }}>{page}</SafeAreaInsetsContext.Provider>
    </DataProvider>));
    assert.equal(document.querySelector("main")!.querySelectorAll('[style*="margin-top: 60px"]').length, 1);
    assert.equal(document.querySelectorAll('[style*="padding-top: 84px"], [style*="padding-top: 124px"]').length, 0);
  }
});
