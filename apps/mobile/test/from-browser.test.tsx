import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Platform } from "react-native";
import { redirectSystemPath } from "../src/app/+native-intent.ts";
import AddServer from "../src/app/add-server.tsx";
import New from "../src/app/new-artifact.tsx";
import { connections } from "../src/connections.ts";
import { DataProvider, type Artifact, type Data, type Library } from "../src/data.ts";
import { Alert as AndroidAlert } from "../src/parts/alert.android.tsx";
import { Alert } from "../src/parts/alert.tsx";
import { Panel } from "../src/parts/panel.tsx";
import { Sheet as AndroidSheet } from "../src/parts/sheet.android.tsx";
import { Sheet } from "../src/parts/sheet.tsx";
import { sampleData } from "../src/samples/data.ts";
import { SignIn } from "../src/screens/sign-in.tsx";
import { onTop } from "../src/from-browser.ts";
import { FromBrowser } from "../src/screens/from-browser.tsx";
import { dropShares, hasFile, listenForShares } from "../src/shares.ts";

const server = "https://pages.example.test/team", card = { slug: "plan", title: "Boat plan", kind: "folder" } as Artifact;
let root: Root, world: Partial<Data> & Pick<Data, "openLibrary">, did: string[], sent: number, shown = <></>;
const real = phone.fetch, { dismiss } = phone, system = Platform.OS;

const link = (url = `${server}/s/plan`, more: Record<string, string> = {}) => `dev.reslope.app:/open?${new URLSearchParams({ url, ...more })}`;
const settle = () => act(() => new Promise(done => setTimeout(done, 5)));
const draw = (more = shown) => act(async () => root.render(<DataProvider value={{ ...sampleData, allowsHttp: false, setAllowsHttp() {}, ...world }}>{shown = more}<FromBrowser /></DataProvider>));
/** The system hands the app an address while it runs. */
const come = async (text = link()) => {
  await act(async () => assert.equal(redirectSystemPath({ path: text, initial: false }), null, "The router goes nowhere by itself"));
  await settle();
};
const buttons = () => [...document.querySelectorAll<HTMLElement>("button, [role=button]")];
const press = (name: string) => act(async () => buttons().find(each => (each.getAttribute("aria-label") ?? each.textContent)!.includes(name))!.click());
/** Adds an account of a server to the phone. */
async function account(subject: string, more: Partial<Library> = {}, baseUrl = server) {
  const { id } = await connections.add({ baseUrl, allowInsecureHttp: true, label: "Team", account: { subject } });
  const library = { id, name: "Team", baseUrl, person: subject, email: `${subject}@example.test`, insecure: false, expired: false, ...more };
  const libraries = [...world.accounts!.libraries, library];
  world.accounts = { libraries, current: libraries[0] };
  return id;
}

beforeEach(async () => {
  (globalThis as any).__DEV__ = false;
  for (const { id } of await connections.list()) await connections.remove(id);
  [did, sent, shown] = [[], 0, <></>];
  phone.went.length = 0;
  phone.fetch = async () => { sent++; throw new Error("No route"); };
  world = {
    accounts: { libraries: [], current: undefined },
    openLibrary: id => { did.push(`library ${id}`); },
    readDetails: async (library, slug, _, version) => { did.push(`ask ${library.id} ${slug} ${version ?? ""}`.trim()); return { card }; },
    openLinked: (library, { slug, title, kind }, version, discussion) => { did.push(["open", library.id, slug, title, kind, version, discussion?.thread, discussion?.message].filter(Boolean).join(" ")); },
  };
  root = createRoot(document.body.appendChild(document.createElement("main")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  phone.fetch = real;
  phone.dismiss = dismiss;
  Platform.OS = system;
  window.history.replaceState(null, "", "/");
  delete (globalThis as any).__DEV__;
});

it("asks the server first, and then opens the artifact with its version over the page that is there", async () => {
  const id = await account("maya");
  await draw();
  await come(link(`${server}/s/plan?version=v2&thread=t1&comments=all&share=key#comment=c1`));
  assert.deepEqual([did, phone.went], [[`ask ${id} plan v2`, `open ${id} plan Boat plan folder v2 c1`], []]);
});

it("opens the link that the page starts with, but not again if Android draws the app anew", async () => {
  const id = await account("maya");
  const to = (slug: string) => link(`${server}/s/${slug}`), opened = (slug: string) => [`ask ${id} ${slug}`, `open ${id} plan Boat plan folder`];
  const start = async (path: string) => {
    await act(async () => root.unmount());
    root = createRoot(document.body.appendChild(document.createElement("main")));
    assert.equal(redirectSystemPath({ path, initial: true }), "/");
    await draw();
    await settle();
    return did.splice(0);
  };
  assert.deepEqual(await start(to("one")), opened("one"));
  assert.deepEqual(await start(to("one")), []);
  // The window was closed, and another link opened it.
  assert.deepEqual(await start(to("two")), opened("two"));
  // One that came while the app ran, whichever of the two Android names then.
  await come(to("three"));
  assert.deepEqual(did.splice(0), opened("three"));
  await come("dev.reslope.app:/signed-in?code=1&state=2");
  assert.deepEqual([await start(to("two")), await start(to("three")), await start(to("three"))], [[], [], []]);
  // The same artifact, with the key of a share link that the app never keeps.
  assert.deepEqual(await start(link(`${server}/s/three?share=SECRETKEY`)), []);
  // While the app runs, the same link counts each time.
  await come(to("three"));
  assert.deepEqual(did.splice(0), opened("three"));
});

it("leaves it to the page to say why there is nothing, and never goes back to the browser", async () => {
  const id = await account("maya");
  world.readDetails = async () => undefined;
  world.openLink = async () => { did.push("browser"); };
  world.openInBrowser = () => { did.push("browser"); };
  await draw();
  await come();
  // Without a title, which the server has not said.
  assert.deepEqual(did, [`open ${id} plan`]);
});

describe("the browser over the app on an iPhone", () => {
  /** It closes when the test says so. */
  let gone: () => Promise<void>;
  beforeEach(() => {
    Platform.OS = "ios";
    phone.dismiss = () => new Promise(done => { did.push("close"); gone = async () => { done(); await settle(); }; });
  });

  it("is gone before the artifact, \"Open with\" or \"Add server\" comes", async () => {
    await draw();
    await come();
    assert.deepEqual([did.splice(0), phone.went], [["close"], []]);
    await gone();
    assert.match(phone.went.splice(0).join(), /add-server/);
    const id = await account("maya");
    await draw();
    await come();
    assert.deepEqual(did.splice(0), ["close"]);
    await gone();
    assert.deepEqual(did.splice(0), [`ask ${id} plan`, `open ${id} plan Boat plan folder`]);
    await account("leo");
    await draw();
    await come();
    assert.doesNotMatch(document.body.textContent!, /Open with/);
    await gone();
    assert.match(document.body.textContent!, /Open with/);
  });

  // An iPhone asks the last system part in the window for the clock's color and the way to turn, and that has to be the page.
  it("leaves nothing of \"Open with\" in the window before the question and after it", async () => {
    phone.dismiss = async () => {};
    await account("maya");
    await account("leo");
    await draw();
    const { innerHTML } = document.querySelector("main:last-of-type")!;
    assert.equal(innerHTML, "");
    await come();
    await press("maya@example.test");
    await act(() => new Promise(done => setTimeout(done, 1_100)));
    assert.equal(document.querySelector("main:last-of-type")!.innerHTML, "");
  });

  it("stays if the link is dropped, and only the last of two links goes on after it", async () => {
    const id = await account("maya");
    await draw(<Sheet open onClose={() => {}} title="Comments"><></></Sheet>);
    await come();
    assert.deepEqual(did, []);
    await draw(<></>);
    await come(link(`${server}/s/one`));
    const first = gone;
    await come(link(`${server}/s/two`));
    await first();
    await gone();
    assert.deepEqual(did, ["close", "close", `ask ${id} two`, `open ${id} plan Boat plan folder`]);
  });

  it("does not hold the link up for good if the system never says that it is gone", async () => {
    const id = await account("maya");
    phone.dismiss = () => new Promise(() => {});
    await draw();
    await come();
    assert.deepEqual(did, []);
    await act(() => new Promise(done => setTimeout(done, 1600)));
    assert.deepEqual(did, [`ask ${id} plan`, `open ${id} plan Boat plan folder`]);
  });

  it("holds nothing up if there is none, and is not asked for on Android", async () => {
    const id = await account("maya"), opened = [`ask ${id} plan`, `open ${id} plan Boat plan folder`];
    phone.dismiss = () => { did.push("refused"); return dismiss(); };
    await draw();
    await come();
    assert.deepEqual(did.splice(0), ["refused", ...opened]);
    Platform.OS = "android";
    await come();
    assert.deepEqual(did, opened);
  });
});

it("puts nothing over the page that shows the same artifact of the same account in the same version", async () => {
  const id = await account("maya"), asked: unknown[] = [];
  let same = true;
  const leave = onTop((...what) => { asked.push(what); return same; });
  await draw();
  await come(link(`${server}/s/plan?version=v2`));
  assert.deepEqual([did.splice(0), asked], [[`ask ${id} plan v2`], [[id, "plan", "v2"]]]);
  same = false;
  await come();
  assert.equal(did.splice(0).length, 2);
  same = true;
  leave();
  await come();
  assert.equal(did.length, 2);
});

describe("the account", () => {
  it("is the person's choice among those of exactly this server", async () => {
    const maya = await account("maya");
    await account("leo");
    await account("eve", {}, "https://pages.example.test");
    await draw();
    for (const named of [{ account: "leo" }, {}, { account: "eve" }] as Record<string, string>[]) {
      await come(link(undefined, named));
      assert.deepEqual(did, []);
      assert.match(document.body.textContent!, /Open with/);
      assert.doesNotMatch(document.body.textContent!, /eve@/);
      await press("maya@example.test");
      await settle();
      assert.deepEqual(did.splice(0), [`ask ${maya} plan`, `open ${maya} plan Boat plan folder`]);
      assert.doesNotMatch(document.body.textContent!, /Open with/);
    }
  });

  it("that is signed out, or whose address is not encrypted, is asked nothing: a press leads to its library", async () => {
    for (const more of [{ expired: true }, { insecure: true }]) {
      world.accounts = { libraries: [], current: undefined };
      for (const { id } of await connections.list()) await connections.remove(id);
      const id = await account("maya", more);
      await draw();
      await come();
      assert.deepEqual([did, phone.went], [[], []]);
      await press("maya@example.test");
      await settle();
      assert.deepEqual([did.splice(0), phone.went.splice(0)], [[`library ${id}`], ["dismissTo /"]]);
    }
  });
});

it("leads to the library of an account whose session ends with the question", async () => {
  const id = await account("maya");
  world.readDetails = async () => {
    const libraries = world.accounts!.libraries.map(library => ({ ...library, expired: true }));
    world.accounts = { libraries, current: libraries[0] };
    await draw();
    return undefined;
  };
  await draw();
  await come();
  // The expired account redraw finishes before the link listener can respond.
  await settle();
  assert.deepEqual([did, phone.went], [[`library ${id}`], ["dismissTo /"]]);
});

describe("a server that is not here yet", () => {
  const params = { address: server, link: link() };

  it("hears only the checked parts of the link, never the key of a share link", async () => {
    await draw();
    await come(link(`${server}/s/plan?share=SECRETKEY&version=v2`, { account: "leo", token: "SECRETKEY" }));
    assert.deepEqual(phone.went, [`navigate ${JSON.stringify({ pathname: "/add-server", params: { address: server, link: link(`${server}/s/plan?version=v2`, { account: "leo" }) } })}`]);
  });

  it("only stands in the field, and in full above it, until the person presses the button", async () => {
    await account("eve", {}, "https://pages.example.test");
    await draw();
    await come();
    assert.deepEqual(phone.went, [`navigate ${JSON.stringify({ pathname: "/add-server", params })}`]);
    window.history.replaceState(null, "", `/?${new URLSearchParams(params)}`);
    const checked: string[] = [];
    world.checkServer = async address => { checked.push(address); return { problem: "unreachable", address }; };
    await draw(<AddServer />);
    await settle();
    assert.equal(document.querySelector("input")!.value, server);
    assert.match(document.body.textContent!, new RegExp(`The link leads to ${server}\\.`));
    assert.deepEqual([checked, did, sent], [[], [], 0]);
    await press("Continue");
    assert.deepEqual(checked, [server]);
  });

  it("leaves the app at the page below after \"Cancel\", also after two quick presses", async () => {
    window.history.replaceState(null, "", `/?${new URLSearchParams(params)}`);
    await draw(<AddServer />);
    await press("Cancel");
    await press("Cancel");
    assert.deepEqual([did, phone.went], [[], ["back"]]);
  });

  it("goes on to the artifact after the sign-in, and nowhere if it was another server", async () => {
    window.history.replaceState(null, "", `/?${new URLSearchParams(params)}`);
    world.checkServer = async () => ({ found: { baseUrl: server, allowInsecureHttp: false, name: "Team" } });
    for (const baseUrl of ["https://other.example.test", server]) {
      let id = "";
      world.signIn = () => ({ open: async () => { id = await account("maya", {}, baseUrl); await draw(); return { ok: true }; }, cancel() {} });
      const { readDetails } = world;
      // The page is gone before the server answers.
      world.readDetails = async (...asked) => { await draw(<></>); return readDetails!(...asked); };
      await draw(<AddServer key={baseUrl} />);
      await press("Continue");
      await settle();
      assert.deepEqual([did.splice(0), phone.went.splice(0)], [baseUrl === server ? [`ask ${id} plan`, `open ${id} plan Boat plan folder`] : [], ["dismissAll"]], baseUrl);
    }
  });
});

describe("after \"Add server\" the link never covers", () => {
  /** The person has just added the server, and `before` happens until it answers. */
  const added = async (before: () => Promise<void>) => {
    window.history.replaceState(null, "", `/?${new URLSearchParams({ address: server, link: link() })}`);
    world.checkServer = async () => ({ found: { baseUrl: server, allowInsecureHttp: false, name: "Team" } });
    world.signIn = () => ({ open: async () => { await account("maya"); await draw(); return { ok: true }; }, cancel() {} });
    world.readDetails = async () => { did.push("ask"); await draw(<></>); await before(); return { card }; };
    await draw(<AddServer />);
    await press("Continue");
    await settle();
    assert.deepEqual(did, ["ask"]);
  };

  it("a question that came while the server was asked", () => added(() => draw(<Alert open title="x" message="" action="x" onAction={() => {}} onCancel={() => {}} />)));

  it("a file from another app that has waited for the first sign-in, also before its page is there", async () => {
    let waiting = [{ value: "file:///group/Lunch.pdf", mimeType: "" }];
    const system = Platform.OS;
    Platform.OS = "ios";
    phone.files.set("group/Lunch.pdf", "%PDF");
    phone.native.ExpoSharing = { getSharedPayloads: () => waiting, clearSharedPayloads() { waiting = []; } };
    try {
      listenForShares()();
      await settle();
      assert.ok(hasFile());
      await added(async () => {});
    } finally {
      await act(async () => dropShares());
      phone.native = {};
      phone.files.clear();
      Platform.OS = system;
    }
  });
});

describe("a link never covers", () => {
  const none = { title: "x", onClose() {}, children: null };
  for (const [what, page] of Object.entries({
    "an open question": <Alert open title="x" message="" action="x" onAction={() => {}} onCancel={() => {}} />, "a question on Android": <AndroidAlert open title="x" message="" action="x" onAction={() => {}} onCancel={() => {}} />,
    "a sheet": <Sheet open {...none} />, "a sheet on Android": <AndroidSheet open {...none} />, "the comments beside a page": <Panel {...none} />, "Add server": <AddServer />, "a file on its way": <New />,
  })) it(what, async () => {
    const id = await account("maya");
    await draw(page);
    await come();
    // Without a file its page leaves by itself.
    assert.deepEqual([did, phone.went.filter(each => each !== "redirect /")], [[], []]);
    // It is dropped, not kept for later.
    await draw(<Sheet open={false} {...none} />);
    await settle();
    assert.deepEqual(did, []);
    await come();
    assert.deepEqual(did, [`ask ${id} plan`, `open ${id} plan Boat plan folder`]);
  });

  it("a sign-in", async () => {
    world.checkServer = async () => ({ found: { baseUrl: "https://other.example.test", allowInsecureHttp: false, name: "Other" } });
    world.signIn = () => ({ open: () => new Promise(() => {}), cancel() {} });
    await draw(<SignIn />);
    await act(async () => { const field = document.querySelector("input")!; Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(field, "other.example.test"); field.dispatchEvent(new window.Event("input", { bubbles: true })); });
    await press("Continue");
    await come();
    assert.deepEqual([did, phone.went], [[], []]);
  });

  it("a question that came while the server was asked", async () => {
    const id = await account("maya");
    let answer = (_?: { card: Artifact }) => {};
    world.readDetails = () => new Promise(done => { answer = done; });
    await draw();
    await come();
    assert.match(document.body.textContent!, /Opening…/);
    await draw(<Alert open title="x" message="" action="x" onAction={() => {}} onCancel={() => {}} />);
    await act(async () => answer({ card }));
    assert.deepEqual(did, []);
    assert.doesNotMatch(document.body.textContent!, /Opening…/);
    // Of two links, the later one counts.
    await draw(<></>);
    await come();
    const first = answer;
    await come(link(`${server}/s/lunch`));
    await act(async () => { first({ card }); answer(); });
    assert.deepEqual(did, [`open ${id} lunch`]);
  });

  it("its own question", async () => {
    const maya = await account("maya");
    await account("leo");
    await draw();
    await come();
    await come(link(`${server}/s/other`));
    await press("maya@example.test");
    await settle();
    assert.deepEqual(did, [`ask ${maya} plan`, `open ${maya} plan Boat plan folder`]);
  });
});

it("does nothing with an address that is no such link, or if the list of servers cannot be read", async () => {
  await account("maya");
  await draw();
  for (const text of ["dev.reslope.app:/signed-in?code=1&state=2", `dev.reslope.app:/signed-in?url=${server}/s/plan`, `dev.reslope.app:/remove?url=${server}/s/plan`, `dev.reslope.desktop:/open?url=${server}/s/plan`,
    link("https://maya@pages.example.test/team/s/plan"), link(`${server}/v/plan`), link("javascript:alert(1)//s/plan"), "dev.reslope.app:/artifact/plan?library=x", "dev.reslope.app:/add-server?address=https://evil.example.test"]) await come(text);
  const { list } = connections;
  connections.list = async () => { throw new Error("Locked"); };
  try { await come(); } finally { connections.list = list; }
  assert.deepEqual([did, phone.went, sent], [[], [], 0]);
});

it("keeps a direct HTTPS discussion target even when the artifact is on top", async () => {
  const id = await account("maya");
  await draw();
  const leave = onTop(() => true);
  try { await come(server + "/s/plan?version=v2&thread=t1&message=m1"); } finally { leave(); }
  assert.deepEqual(did, [`ask ${id} plan v2`, `open ${id} plan Boat plan folder v2 t1 m1`]);
});

it("opens only the checked browser address on request without probing the server", async () => {
  const params = { address: server, link: link(server + "/s/plan?version=v2&next=https://other.test") };
  window.history.replaceState(null, "", `/?${new URLSearchParams(params)}`);
  world.openLink = async url => { did.push(url); };
  await draw(<AddServer />);
  assert.deepEqual([did, sent], [[], 0]);
  await press("Continue in browser");
  assert.deepEqual([did, sent], [[server + "/s/plan?version=v2&browser=1"], 0]);
});
