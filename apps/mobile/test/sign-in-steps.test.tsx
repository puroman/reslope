import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BackHandler } from "react-native";
import { DataProvider, type Data, type SignInProblem, type SigningIn } from "../src/data.ts";
import { sampleData } from "../src/samples/data.ts";
import { SignIn } from "../src/screens/sign-in.tsx";
import { words } from "../src/screens/sign-in-waiting.tsx";

type Result = Awaited<ReturnType<SigningIn["open"]>>;
let root: Root;
/** How often the browser was opened, for how many attempts, how many the person has given up, and how the page was left. */
let opened: ((result: Result) => Promise<void>)[], attempts: number, cancelled: number, left: string[];
let back: (() => boolean | null | undefined) | undefined;
const adding = { onCancel: () => { left.push("cancelled"); }, onSignedIn: () => { left.push("signed in"); } };
const data: Data = {
  ...sampleData,
  checkServer: async () => ({ found: { baseUrl: "https://team.example.test", allowInsecureHttp: false, name: "Team" } }),
  signIn: () => {
    attempts++;
    return { open: () => new Promise(resolve => { opened.push(result => act(async () => resolve(result))); }), cancel: () => { cancelled++; } };
  },
  accounts: { libraries: [] },
  openLibrary() {},
  allowsHttp: false,
  setAllowsHttp() {},
};
const text = () => document.body.textContent!;
const button = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="button"]')].find(each => each.textContent === name)!;
const press = (name: string) => act(async () => button(name).click());
const input = () => document.querySelector("input");

BackHandler.addEventListener = ((_: string, handler: typeof back) => { back = handler; return { remove() { back = undefined; } }; }) as typeof BackHandler.addEventListener;

beforeEach(async () => {
  [opened, attempts, cancelled, left, back] = [[], 0, 0, [], undefined];
  announced.length = 0;
  root = createRoot(document.body.appendChild(document.createElement("main")));
  await act(async () => root.render(<DataProvider value={data}><SignIn adding={adding} /></DataProvider>));
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input(), "team.example.test");
    input()!.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await press("Continue");
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("opens the browser after Continue and says when the person is signed in", async () => {
  assert.equal(opened.length, 1);
  assert.equal(button("Signing in…").getAttribute("aria-disabled"), "true");
  assert.equal(back, undefined);
  await opened[0]({ ok: true });
  assert.deepEqual([left, announced], [["signed in"], []]);
});

it("waits after the browser was closed, and opens it again for the same attempt", async () => {
  await opened[0]({ ok: false, reason: "closed" });
  assert.match(text(), /Finish signing inteam\.example\.test hasn’t approved this phone yet\./);
  assert.deepEqual(announced, ["Finish signing in. team.example.test hasn’t approved this phone yet."]);
  await press("Reopen");
  assert.equal(button("Signing in…").getAttribute("aria-busy"), "true");
  assert.deepEqual([opened.length, attempts], [2, 1]);
  await opened[1]({ ok: true });
  assert.deepEqual(left, ["signed in"]);
});

for (const way of ["Cancel", "Android's way back"]) {
  it(`goes back to the address with ${way}, and hears nothing more of the attempt`, async () => {
    await opened[0]({ ok: false, reason: "closed" });
    await press("Reopen");
    announced.length = 0;
    if (way === "Cancel") await press("Cancel");
    else await act(async () => assert.equal(back!(), true));
    assert.equal(cancelled, 1);
    assert.equal(input()!.value, "team.example.test");
    await opened[1]({ ok: false, reason: "invalid-return" });
    assert.ok(input());
    assert.deepEqual(announced, []);
    assert.equal(back, undefined);
    await press("Continue");
    assert.equal(attempts, 2);
  });
}

it("stays with a newer attempt if Cancel came too late for the first", async () => {
  await opened[0]({ ok: false, reason: "closed" });
  await press("Reopen");
  await press("Cancel");
  await press("Continue");
  await opened[1]({ ok: true });
  assert.deepEqual([left, cancelled], [[], 1]);
  assert.ok(button("Signing in…"));
  await opened[2]({ ok: true });
  assert.deepEqual([left, cancelled], [["signed in"], 1]);
});

it("gives the attempt up when the page closes, and does not go on to the library", async () => {
  await act(async () => root.render(null));
  assert.equal(cancelled, 1);
  await opened[0]({ ok: true });
  assert.deepEqual(left, []);
});

it("has nothing to give up when the page closes after the sign-in", async () => {
  await opened[0]({ ok: true });
  await act(async () => root.render(null));
  assert.equal(cancelled, 0);
});

it("has a title and a way out only where there is a library already", async () => {
  assert.match(text(), /^Add server/);
  assert.doesNotMatch(text(), /Open your library/);
  await act(async () => document.querySelector<HTMLElement>("[aria-label=Cancel]")!.click());
  assert.deepEqual(left, ["cancelled"]);
  await act(async () => root.render(<DataProvider value={data}><SignIn key="first" /></DataProvider>));
  assert.match(text(), /^Open your library/);
  assert.equal(document.querySelector("[aria-label=Cancel]"), null);
});

it("opens the browser once for two quick presses", async () => {
  for (const [round, name] of ["Reopen", "Try again"].entries()) {
    await opened[round]({ ok: false, reason: round ? "offline" : "closed" });
    await act(async () => { const each = button(name); each.click(); each.click(); });
    assert.equal(opened.length, round + 2);
  }
});

it("has words for every reason", async () => {
  const reasons: SignInProblem[] = [...(["closed", "no-browser", "offline", "signed-out", "declined", "wrong-account", "already-signed-in", "invalid-return", "expired", "too-old", "storage"] as const)
    .map(reason => ({ ok: false as const, reason })), { ok: false, reason: "busy", retryAfter: 60 }, { ok: false, reason: "busy", retryAfter: 300 }];
  let round = 0;
  for (const problem of reasons) {
    await opened[round++](problem);
    const said = words(problem, "team.example.test");
    assert.ok(text().includes(said.title + said.text), problem.reason);
    assert.equal(announced.at(-1), `${said.title}. ${said.text}`);
    await press(["closed", "invalid-return"].includes(problem.reason) ? "Reopen" : "Try again");
  }
  assert.match(words(reasons.at(-1)!, "").text, /5 minutes/);
});
