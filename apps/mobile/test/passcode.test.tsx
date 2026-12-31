import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppState, Dimensions, Keyboard, Platform } from "react-native";
import { accountsNow, loadAccounts, openLibrary } from "../src/accounts.ts";
import { connections, requests } from "../src/connections.ts";
import type { Copy } from "../src/copies.ts";
import { DataProvider, type Artifact, type Data } from "../src/data.ts";
import type { Entered } from "../src/passcode-answer.ts";
import { enterPasscode, isUnlocked } from "../src/passcodes.ts";
import { recentsOf } from "../src/recents.ts";
import { sampleData, team } from "../src/samples/data.ts";
import { ArtifactPage } from "../src/screens/artifact.tsx";

const settled = () => new Promise(done => setTimeout(done, 5));
const system = Platform.OS;
/** What the server says about the artifact, what it was asked, and what it answers to a passcode. */
let root: Root, world: Partial<Data>, asks: boolean, is: "missing" | "open", did: string[], entered: string[], answer: (is: Entered) => Promise<void>, signal: AbortSignal;

const draw = (more: Partial<ComponentProps<typeof ArtifactPage>> = {}) => act(async () => {
  root.render(<DataProvider value={{ ...sampleData, allowsHttp: false, setAllowsHttp() {}, openLibrary() {}, recents: () => ({ opened: [], words: [] }),
    previewAddress: async (_library, _slug, _signal, { version = "v4" }) => {
      did.push(`address ${version}`);
      return is === "missing" ? { ok: false, reason: "missing" } : { ok: true, address: { url: "https://team.example.test/api/preview/a~key/", versionId: version, binding: "b", expiresAt: Date.now() + 1_800_000 } };
    },
    isGone: async () => { did.push("gone"); return is === "missing"; },
    readDetails: async () => { did.push("details"); return asks ? { passcode: true } : undefined; },
    enterPasscode: (_library, _slug, passcode, stop) => { entered.push(passcode); signal = stop; return new Promise(done => { answer = is => act(async () => { done(is); await settled(); }); }); },
    ...world }}>
    <ArtifactPage library={team} slug="a" title="" onCopies={() => {}} onBack={() => {}} onLeave={() => {}} {...more} />
  </DataProvider>);
  await settled();
});
const field = () => document.querySelector("input")!;
const type = (text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(field(), text);
  field().dispatchEvent(new window.Event("input", { bubbles: true }));
});
const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=button]")].find(each => (each.getAttribute("aria-label") ?? each.textContent)!.replace(/, \d+ unread$/, "") === name);
const press = (name = "Open") => act(async () => { button(name)!.click(); await settled(); });
const text = () => document.body.textContent!;
const headings = () => [...document.querySelectorAll("[role=heading], h1, h2")].map(each => each.textContent);
const asking = "This artifact asks for a passcode", missing = "This artifact isn’t here";

beforeEach(() => {
  [world, asks, is, did, entered] = [{}, true, "missing", [], []];
  announced.length = 0;
  root = createRoot(document.body.appendChild(document.createElement("main")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  mock.restoreAll();
  Platform.OS = system;
});

describe("the page that asks for a passcode", () => {
  it("comes only if the server says so, and has no name that the phone does not know", async () => {
    await draw();
    assert.deepEqual([headings(), did], [["This artifact", asking], ["address v4", "details"]]);
    assert.match(text(), /The person who shared this artifact can give you the passcode\.PasscodeCapital and small letters are the same\.Open$/);
    await act(async () => root.unmount());
    root = createRoot(document.querySelector("main")!);
    asks = false;
    did = [];
    await draw();
    assert.ok(text().includes(missing) && !text().includes("passcode") && !field());
    // The same question, whatever the answer.
    assert.deepEqual(did, ["address v4", "details"]);
  });

  it("has the title that the card or the phone has", async () => {
    await draw({ title: "Boat plan" });
    assert.equal(headings()[0], "Boat plan");
    world.recents = () => ({ opened: [{ slug: "b", title: "Lunch" }, { slug: "a", title: "Sail plan" }] as Artifact[], words: [] });
    await draw({ title: "" });
    assert.equal(headings()[0], "Sail plan");
  });

  it("offers and learns no words in its field", async () => {
    await draw();
    assert.deepEqual(["autocomplete", "autocorrect", "spellcheck", "autocapitalize", "maxlength"].map(name => field().getAttribute(name)), ["off", "off", "false", "characters", "64"]);
    assert.equal(field().type, "text");
  });

  it("is not for a person who came with a share link", async () => {
    await draw({ version: "v2", goal: { thread: "t", message: "m", page: "/", link: { id: "l", site: "s" }, onThere() {}, onGone() {} } as never });
    assert.deepEqual([field(), did.includes("details")], [null, false]);
  });

  it("is not for a shortcut, which leads to one artifact only", async () => {
    await draw({ title: "Boat plan", shortcut: { siteId: "s", versionId: "v4" } });
    assert.ok(text().includes("Can’t open shortcut"));
    assert.deepEqual([field(), did.includes("details")], [null, false]);
  });

  it("takes away the copy that the sidebar made of a pin", async () => {
    await draw({ pin: 1 });
    assert.ok(text().includes(asking));
    assert.ok(did.includes("gone"));
  });

  it("takes away the copy that the phone keeps", async () => {
    let removed = 0;
    const copy = { name: "one", slug: "a", version: "v4", number: 4, account: team.id } as Copy;
    world = { copies: { ...sampleData.copies, all: async () => [copy], find: async () => copy }, isGone: async () => { removed++; return true; } };
    await draw();
    assert.ok(text().includes(asking));
    assert.equal(removed, 1);
  });
});

describe("a passcode", () => {
  it("opens the artifact, which the phone then offers no copy of", async () => {
    Platform.OS = "ios";
    viewSize = { width: 400, height: 800 };
    Object.assign(Dimensions.get("window"), viewSize);
    let unlocked = false;
    world = { isUnlocked: () => unlocked, recents: () => ({ opened: [{ slug: "a", title: "Boat plan", kind: "single" }] as Artifact[], words: [] }) };
    await draw();
    await type(" harbour ");
    await press();
    assert.deepEqual(entered, ["harbour"]);
    [unlocked, is] = [true, "open"];
    await answer("open");
    assert.ok(document.querySelector("iframe") && !field());
    const shows = async () => {
      await act(async () => { webView.told.onLoadStart!({} as never); webView.told.onLoadProgress!({ nativeEvent: { progress: 1 } } as never); (webView.told as { onPageEdges: (event: object) => void }).onPageEdges({ nativeEvent: { top: "#ffffff", bottom: "#ffffff" } }); await settled(); });
      await press("Full screen");
      await press("Show controls");
      await press("More");
      return [Boolean(button("Versions")), Boolean(button("Keep offline"))];
    };
    assert.deepEqual(await shows(), [true, false]);
    await act(async () => root.unmount());
    root = createRoot(document.querySelector("main")!);
    unlocked = false;
    await draw();
    assert.deepEqual(await shows(), [true, true]);
  });

  for (const [is, words, stays] of [
    ["wrong", "Incorrect passcode", false], ["slow", "Too many attempts. Try again later.", true],
    ["unreachable", "Team can’t be reached", true], ["problem", "The server cannot answer right now.", true],
  ] as const) it(`that is ${is} says so, also to a screen reader, and can be sent again`, async () => {
    await draw();
    await type("harbour");
    await press();
    await answer(is);
    assert.deepEqual([field().value, announced, text().includes(words), did], [stays ? "harbour" : "", [words], true, ["address v4", "details"]]);
    assert.equal(/border-destructive/.test(field().dataset.class!), is === "wrong");
    await type("harbour2");
    assert.ok(!text().includes(words));
    await press();
    assert.deepEqual(entered, ["harbour", "harbour2"]);
  });

  it("opens a document without pages as one, although the link did not say what it is", async () => {
    world = { recents: () => ({ opened: [{ slug: "a", title: "Yearbook", kind: "document" }] as Artifact[], words: [] }),
      previewAddress: async () => ({ ok: true, address: { url: "https://team.example.test/api/preview/a~key/", versionId: "v4", binding: "b", expiresAt: Date.now() + 1_800_000, uses: ["downloads"] } }) };
    await draw();
    assert.ok(button("Open in browser") && !document.querySelector("iframe"));
  });

  it("that is empty is not sent", async () => {
    await draw();
    await type("  ");
    await press();
    assert.deepEqual([entered, announced, text().includes("Enter the passcode.")], [[], ["Enter the passcode."], true]);
  });

  it("is sent once, however often the person presses", async () => {
    await draw();
    await type("harbour");
    await act(async () => { const open = button("Open")!; open.click(); open.click(); await settled(); });
    assert.deepEqual([entered.length, Boolean(button("Checking…")), field().readOnly], [1, true, true]);
    await answer("wrong");
    assert.deepEqual([Boolean(button("Open")), field().readOnly], [true, false]);
  });

  it("ends when the person goes back, whatever the server says then", async () => {
    await draw();
    await type("harbour");
    await press();
    await act(async () => { window.dispatchEvent(new window.Event("leave")); });
    assert.equal(signal.aborted, true);
    did = [];
    await answer("open");
    assert.deepEqual([did, announced], [[], []]);
    await act(async () => { window.dispatchEvent(new window.Event("back")); });
    await press();
    assert.equal(entered.length, 2);
    await act(async () => root.unmount());
    assert.equal(signal.aborted, true);
    root = createRoot(document.querySelector("main")!);
  });
});

it("is asked for again while the person reads, with other words if they have entered one", async () => {
  is = "open";
  let unlocked = true;
  const waits = new Set<(now: string) => void>();
  mock.method(AppState, "addEventListener", (_: string, each: (now: string) => void) => { waits.add(each); return { remove: () => { waits.delete(each); } }; });
  world.isUnlocked = () => unlocked;
  for (const words of ["Enter the passcode again. The person who shared this artifact can give you the current one.", "The person who shared this artifact can give you the passcode."]) {
    is = "open";
    await draw({ title: "Boat plan" });
    assert.ok(document.querySelector("iframe"));
    is = "missing";
    await act(async () => { for (const now of ["background", "active"]) for (const each of [...waits]) each(now); await settled(); });
    assert.ok(text().includes(asking) && text().includes(words) && !document.querySelector("iframe"));
    await act(async () => root.unmount());
    root = createRoot(document.querySelector("main")!);
    unlocked = false;
  }
});

it("goes to the field again when a turned phone has put it somewhere else", async () => {
  const tops: number[] = [], view = window.HTMLElement.prototype as unknown as { scroll: unknown }, before = view.scroll, size = viewSize;
  view.scroll = function ({ top }: { top: number }) { tops.push(top); };
  try {
    const named = { Passcode: { y: 28, height: 56 } };
    viewSize = { ...size, y: 331, named };
    await draw();
    await act(async () => { keyboard.keyboardDidShow!({ endCoordinates: { height: 300, screenY: 500 } }); });
    const upright = tops.at(-1)!;
    viewSize = { ...size, y: 280, named };
    await draw({ title: "Boat plan" });
    assert.equal(tops.at(-1), upright - 51);
  } finally { [view.scroll, viewSize] = [before, size]; }
});

it("goes to the field itself, without its label, if both do not fit above the keyboard", async () => {
  const tops: number[] = [], view = window.HTMLElement.prototype as unknown as { scroll: unknown }, before = view.scroll, size = viewSize;
  view.scroll = function ({ top }: { top: number }) { tops.push(top); };
  const named = { Passcode: { y: 28, height: 56 } };
  try {
    viewSize = { ...size, y: 200, height: 800, named };
    await draw();
    await act(async () => { keyboard.keyboardDidShow!({ endCoordinates: { height: 300, screenY: 500 } }); });
    const both = tops.at(-1)!, header = 200 - 4 - both;
    // The label is 28 with its gap, the field 56, and 4 stay free above.
    for (const [room, more] of [[88, 0], [87, 28]] as const) {
      viewSize = { ...size, y: 200, height: header + room, named };
      await draw({ title: `Boat plan ${room}` });
      assert.equal(tops.at(-1), both + more);
    }
  } finally { [view.scroll, viewSize] = [before, size]; }
});

it("keeps the field and then the answer in sight", async () => {
  const went: string[] = [], view = window.HTMLElement.prototype as unknown as { scroll: unknown };
  const before = view.scroll;
  view.scroll = function ({ top }: { top: number }) { went.push(top > 0 ? "down" : `to ${top}`); };
  try {
    await draw();
    await type("harbour");
    const dismiss = mock.method(Keyboard, "dismiss", () => {});
    await act(async () => { keyboard.keyboardDidShow!({ endCoordinates: { height: 300, screenY: 500 } }); });
    const typing = went.length;
    await press();
    assert.deepEqual([typing > 0, dismiss.mock.callCount()], [true, 1]);
    await act(async () => { keyboard.keyboardDidHide!({ endCoordinates: { height: 0, screenY: 800 } }); });
    const sent = went.length;
    await answer("wrong");
    assert.ok(went.length > sent);
  } finally { view.scroll = before; }
});

describe("the server", () => {
  const real = phone.fetch, secret = "HARBOUR-7";
  let sent: { url: string; init: RequestInit }[], status: number, body: string, away: boolean;
  const never = new AbortController().signal;
  beforeEach(() => {
    [sent, status, body, away] = [[], 200, "{}", false];
    phone.fetch = async (url, init) => {
      if (!String(url).endsWith("/unlock")) {
        const { pathname, protocol } = new URL(url), headers = { "content-type": "application/json", "reslope-account": new Headers(init.headers).get("reslope-account") ?? "" };
        if (pathname === "/api/v1/auth/app-session") return new Response(JSON.stringify({ account: { id: "alex" }, expiresAt: Date.now() + 1e6 }), { headers: { ...headers, "set-cookie": `${protocol === "https:" ? "__Host-" : ""}reslope_session=alex; Path=/` } });
        return new Response(JSON.stringify(pathname === "/api/v1/auth/me" ? { user: new Headers(init.headers).has("cookie") ? { id: "alex" } : null } : { displayName: "Team", version: "0.4.2", features: [] }), { headers });
      }
      sent.push({ url: String(url), init });
      if (away) throw new Error("No route");
      return new Response(body, { status, headers: { "content-type": "application/json", "reslope-account": new Headers(init.headers).get("reslope-account") ?? "" } });
    };
  });
  afterEach(async () => {
    for (const { id } of await connections.list()) { await requests.signOut(id); await connections.remove(id); }
    phone.fetch = real;
    phone.files.clear();
    await loadAccounts();
  });
  const add = async () => {
    const { id } = await connections.add({ baseUrl: "https://team.example.test", allowInsecureHttp: false, label: "Team", account: { subject: "alex", email: "alex@example.test" } }, { accessToken: "alex", refreshToken: "alex" });
    await loadAccounts();
    openLibrary(id);
    return accountsNow()!.libraries.find(library => library.id === id)!;
  };

  // What the real server says to a passcode is in test/app-requests.test.ts. These are the answers of others, and what the phone keeps of a 404.
  it("gets it once as JSON, and no answer but a yes counts as an unlock", async () => {
    const alex = await add();
    for (const [answers, text, is] of [
      [403, "<h1>Blocked</h1>", "problem"], [403, "{}", "problem"], [403, "null", "problem"], [403, '{"error":"Blocked","code":"origin"}', "problem"], [500, "{}", "problem"], [404, "{}", "open"],
    ] as const) {
      [status, body, sent] = [answers, text, []];
      assert.deepEqual([await enterPasscode(alex, "a", secret, never), sent.length, isUnlocked(alex, "a")], [is, 1, false], `${answers} ${text}`);
    }
    [status, body, sent] = [200, "{}", []];
    assert.equal(await enterPasscode(alex, "a", secret, never), "open");
    const [{ url, init }] = sent as [typeof sent[number]];
    assert.deepEqual([url, init.method, new Headers(init.headers).get("content-type"), new TextDecoder().decode(await new Response(init.body).arrayBuffer())],
      ["https://team.example.test/api/v1/artifacts/a/main-sharing/unlock", "POST", "application/json", JSON.stringify({ passcode: secret })]);
    assert.deepEqual([isUnlocked(alex, "a"), isUnlocked(alex, "b"), isUnlocked({ ...alex, id: "other" }, "a")], [true, false, false]);
    away = true;
    assert.equal(await enterPasscode(alex, "a", secret, never), "unreachable");
  });

  it("is the only one that gets it: no route, file, log or recent list has it", async () => {
    const alex = await add(), logged: unknown[] = [];
    for (const name of ["log", "info", "warn", "error", "debug"] as const) mock.method(console, name, (...all: unknown[]) => { logged.push(...all); });
    phone.went.length = 0;
    world = { enterPasscode, isUnlocked };
    await draw({ library: alex });
    for (const [answers, text] of [[403, '{"error":"Incorrect passcode"}'], [429, "{}"], [500, "{}"], [200, "{}"]] as const) {
      [status, body] = [answers, text];
      if (answers === 200) is = "open";
      await type(secret);
      await press();
      await act(() => new Promise(done => setTimeout(done, 30)));
    }
    assert.ok(document.querySelector("iframe"));
    const kept = [...phone.files].map(([name, file]) => `${name} ${ArrayBuffer.isView(file) ? new TextDecoder().decode(file as never) : JSON.stringify(file)}`);
    assert.doesNotMatch([JSON.stringify(phone.went), kept.join(), logged.map(String).join(), announced.join(), JSON.stringify(recentsOf(alex)), document.body.innerHTML].join(), new RegExp(secret, "i"));
    assert.equal(sent.length, 4);
  });
});
