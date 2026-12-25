import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { accountsNow, loadAccounts, openLibrary, signInTo, useAccounts } from "../src/accounts.ts";
import AddServer from "../src/app/add-server.tsx";
import Start from "../src/app/index.tsx";
import SettingsPage from "../src/app/settings.tsx";
import Welcome from "../src/app/welcome.tsx";
import { checkServer, connections, requests } from "../src/connections.ts";
import { DataProvider } from "../src/data.ts";
import { setAllowsHttp, useAllowsHttp } from "../src/settings.ts";

const team = { baseUrl: "https://team.example.test", allowInsecureHttp: false, name: "Team" };
const studio = { baseUrl: "https://studio.example.test", allowInsecureHttp: false, name: "Studio" };
const plain = { baseUrl: "http://10.0.4.12", allowInsecureHttp: true, name: "Depot" };

interface Asked { origin: string; path: string; headers: Headers }
let asked: Asked[];
/** Addresses that the browser opened, and who approves there. */
let opened: URL[], person: string;
/** Holds back the answers to requests for this path. */
let held: { path: string; go: Promise<void> } | undefined;

/** Servers where everybody can sign in. A token, a code and a session are the person's name. */
function answer({ path, headers }: Asked, body: string) {
  const json = (value: object, more = {}) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json", ...more } });
  if (path === "/oauth/token") { const name = new URLSearchParams(body).get("code"); return json({ access_token: name, refresh_token: name, expires_in: 3600 }); }
  if (path === "/oauth/revoke") return json({});
  const name = headers.get("authorization")?.slice(7) ?? headers.get("cookie")?.split("=")[1];
  if (path === "/api/v1/auth/app-session") return json({ account: { id: name }, expiresAt: Date.now() + 1e6 }, { "set-cookie": `__Host-reslope_session=${name}; Path=/` });
  if (path === "/api/v1/auth/me") return json({ user: name ? { id: name, email: `${name}@example.test`, displayName: name } : null });
  return json({ of: name }, { "reslope-account": headers.get("reslope-account") });
}

const real = phone.fetch;
beforeEach(() => {
  [asked, opened, person, held] = [[], [], "alex", undefined];
  phone.went.length = 0;
  phone.fetch = async (address, init) => {
    const { origin, pathname } = new URL(address), request = { origin, path: pathname, headers: new Headers(init.headers) };
    asked.push(request);
    if (pathname === held?.path) await held.go;
    return answer(request, String(init.body ?? ""));
  };
  phone.browser = async (address, to) => {
    const url = new URL(address), back = url.searchParams.get("return_to");
    opened.push(url);
    const { searchParams } = back ? new URL(back, url) : url;
    return { type: "success", url: `${to}?${new URLSearchParams({ state: searchParams.get("state")!, iss: url.origin, code: person })}` };
  };
});
afterEach(async () => {
  phone.full = false;
  for (const { id } of await connections.list()) {
    await requests.signOut(id);
    await connections.remove(id);
  }
  phone.fetch = real;
  setAllowsHttp(false);
  await loadAccounts();
});

const add = async (server: typeof team, name: string) => {
  person = name;
  assert.deepEqual(await signInTo(server).open(), { ok: true });
  return accountsNow()!.current!.id;
};
const listed = () => accountsNow()!.libraries.map(({ name, email }) => `${name} ${email}`);
const current = () => { const { name, email } = accountsNow()!.current!; return `${name} ${email}`; };

describe("several accounts", () => {
  it("brings each new one to the screen, and lets the person choose where the browser knows one", async () => {
    await add(team, "alex");
    await add(team, "sam");
    await add(studio, "alex");
    assert.deepEqual(listed(), ["Team alex@example.test", "Team sam@example.test", "Studio alex@example.test"]);
    assert.equal(current(), "Studio alex@example.test");
    assert.deepEqual(opened.map(({ origin, pathname, searchParams }) => [origin, pathname, searchParams.get("switch_account")]),
      [[team.baseUrl, "/oauth/authorize", null], [team.baseUrl, "/api/auth/login", "1"], [studio.baseUrl, "/oauth/authorize", null]]);
  });

  it("opens an account that is already there and does not double it", async () => {
    const alex = await add(team, "alex");
    await add(team, "sam");
    const { arrival } = accountsNow()!;
    assert.equal(await add(team, "alex"), alex);
    assert.deepEqual(listed(), ["Team alex@example.test", "Team sam@example.test"]);
    assert.notEqual(accountsNow()!.arrival, arrival);
    await loadAccounts();
    assert.equal(accountsNow()!.current!.id, alex);
  });

  it("remembers a switch for the next start", async () => {
    const alex = await add(team, "alex");
    await add(studio, "alex");
    openLibrary(alex);
    assert.deepEqual([current(), accountsNow()!.arrival], ["Team alex@example.test", undefined]);
    await loadAccounts();
    assert.equal(accountsNow()!.current!.id, alex);
    openLibrary("nobody");
    assert.equal(accountsNow()!.current!.id, alex);
  });

  it("switches on a phone without space too", async () => {
    const alex = await add(team, "alex");
    await add(studio, "alex");
    phone.full = true;
    openLibrary(alex);
    await connections.list();
    assert.equal(accountsNow()!.current!.id, alex);
  });

  it("leaves out an account whose secrets are gone, also if it was the last one open", async () => {
    await add(team, "alex");
    const sam = await add(studio, "sam");
    phone.secrets.delete(`tokens.${sam}`);
    await loadAccounts();
    assert.deepEqual([listed(), current()], [["Team alex@example.test"], "Team alex@example.test"]);
  });

  for (const [where, second] of [["the same server", team], ["two servers", studio]] as const) {
    it(`gives a late answer only to the account that asked, on ${where}`, async () => {
      const alex = await add(team, "alex"), sam = await add(second, "sam");
      openLibrary(alex);
      const late = Promise.withResolvers<void>();
      held = { path: "/api/v1/late", go: late.promise };
      const of = async (id: string, base: string, path: string) => (await (await requests.fetchFor(id)(base + path)).json()).of;
      const first = of(alex, team.baseUrl, "/api/v1/late");
      openLibrary(sam);
      const before = accountsNow();
      assert.equal(await of(sam, second.baseUrl, "/api/v1/feed"), "sam");
      late.resolve();
      assert.equal(await first, "alex");
      assert.equal(accountsNow(), before);
      for (const { origin, path, headers } of asked.filter(each => ["/api/v1/late", "/api/v1/feed"].includes(each.path))) {
        const [whose, server] = path === "/api/v1/late" ? ["alex", team] : ["sam", second];
        assert.deepEqual([origin, headers.get("cookie"), headers.get("reslope-account")], [server.baseUrl, `__Host-reslope_session=${whose}`, whose]);
      }
      await assert.rejects(requests.fetchFor(sam)(plain.baseUrl + "/api/v1/feed"), /outside connection/);
    });
  }

  it("does not take the place of the open library if Cancel came too late", async () => {
    const alex = await add(team, "alex"), { arrival } = accountsNow()!;
    /** Cancel comes when the sign-in is saved already. */
    const late = async (server: typeof team) => {
      const attempt = signInTo(server), { rename } = connections;
      connections.rename = async (...all) => { attempt.cancel(); return rename(...all); };
      try { assert.deepEqual(await attempt.open(), { ok: true }); } finally { connections.rename = rename; }
    };
    await late(studio);
    assert.deepEqual([listed().length, accountsNow()!.current!.id, accountsNow()!.arrival], [2, alex, arrival]);
    // Without another library there is nothing to stay with.
    for (const { id } of await connections.list()) await connections.remove(id);
    await loadAccounts();
    await late(studio);
    assert.equal(current(), "Studio alex@example.test");
  });
});

describe("the pages", () => {
  let root: Root;
  const pages = { "/": Start, "/welcome": Welcome, "/settings": SettingsPage, "/add-server": AddServer };
  function App({ at }: { at: keyof typeof pages }) {
    const accounts = useAccounts(), allowsHttp = useAllowsHttp(), Page = pages[at];
    return accounts && <DataProvider value={{ checkServer, signIn: signInTo, accounts, openLibrary, allowsHttp, setAllowsHttp }}><Page /></DataProvider>;
  }
  const draw = (at: keyof typeof pages = "/") => act(async () => root.render(<App key={at} at={at} />));
  const text = () => document.body.textContent!;
  const button = (start: string) => [...document.querySelectorAll<HTMLElement>("button, [role=button]")].find(each => each.textContent!.startsWith(start))!;
  const press = (start: string) => act(async () => button(start).click());
  const menuLabel = () => document.querySelector("nav")!.getAttribute("aria-label") ?? document.querySelector("nav")!.textContent;

  beforeEach(() => { root = createRoot(document.body.appendChild(document.createElement("main"))); });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
  });

  it("goes from the address to the library and says once who is signed in", async () => {
    await draw();
    assert.deepEqual(phone.went.splice(0), ["redirect /welcome"]);
    await draw("/welcome");
    const input = document.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input, "team.example.test");
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    const other = phone.fetch;
    phone.fetch = async (address, init) => address.endsWith("/api/v1/instance")
      ? new Response(JSON.stringify({ displayName: "Team", signInEnabled: true, apiVersions: ["1"], features: ["app-session", "app-sign-in-phone", "preview-address"] })) : other(address, init);
    await press("Continue");
    await act(async () => { while (!accountsNow()!.current) await new Promise(done => setTimeout(done, 5)); });
    assert.deepEqual(phone.went, ["redirect /"]);
    await draw();
    assert.match(text(), /Signed in to Team/);
  });

  it("has the person and Settings in the menu of one library", async () => {
    await add(team, "alex");
    await draw();
    assert.equal(document.querySelectorAll("[role=switch]").length, 0);
    assert.equal(button("alex").textContent, "alexalex@example.test");
    await press("Settings");
    assert.deepEqual(phone.went, ["navigate /settings"]);
    assert.ok(menuLabel());
  });

  it("changes the whole library with the menu, and leaves nothing of the earlier one", async () => {
    await add(studio, "alex");
    await add(team, "alex");
    await add(team, "sam");
    await draw();
    assert.match(text(), /Signed in to Team/);
    const rows = () => [...document.querySelectorAll("[role=switch]")].map(each => [each.textContent, each.getAttribute("aria-checked")]);
    assert.deepEqual(rows(), [["Studioalex@example.test", "false"], ["Teamalex@example.test", "false"], ["Teamsam@example.test", "true"]]);
    await press("Studio");
    assert.deepEqual(rows().map(([, on]) => on), ["true", "false", "false"]);
    assert.equal([...document.querySelectorAll("[role=heading], [role=header], h1")].at(-1)!.textContent, "Studio");
    assert.doesNotMatch(text(), /Signed in/);
    await press("Teamsam");
    assert.doesNotMatch(text(), /Signed in/);
  });

  it("says it again when the person signs in to the open library again", async () => {
    await add(team, "alex");
    await draw();
    const nodes = () => document.querySelector("main > div");
    const before = nodes();
    await act(async () => { await add(team, "alex"); });
    assert.notEqual(nodes(), before);
    assert.match(text(), /Signed in to Team/);
  });

  it("keeps the menu where http is switched off, and leads to the setting", async () => {
    setAllowsHttp(true);
    await add(team, "alex");
    await add(plain, "alex");
    await draw();
    assert.doesNotMatch(text(), /isn’t encrypted/);
    await act(async () => setAllowsHttp(false));
    assert.match(text(), /Depot’s address isn’t encrypted/);
    await press("Open Reslope settings");
    assert.deepEqual(phone.went, ["navigate /settings"]);
    await press("Team");
    assert.doesNotMatch(text(), /isn’t encrypted/);
    assert.equal(current(), "Team alex@example.test");
  });

  it("lists the accounts in Settings, without a button on them, and tells equal ones apart by address", async () => {
    await add(team, "alex");
    await add({ ...studio, name: "Team" }, "alex");
    await add(studio, "sam");
    await draw("/settings");
    for (const part of ["Servers", "Teamteam.example.test", "Teamstudio.example.test", "Studiosam@example.test", "Reslope 1.2.3"]) assert.ok(text().includes(part), part);
    assert.deepEqual([...document.querySelectorAll("button")].map(each => each.textContent), ["Add server", "Allow unencrypted servers"]);
    await press("Allow");
    assert.equal(button("Allow").getAttribute("aria-checked"), "true");
    await press("Add server");
    assert.deepEqual(phone.went, ["navigate /add-server"]);
  });

  it("leaves Add server for Settings", async () => {
    await add(team, "alex");
    await draw("/add-server");
    await act(async () => document.querySelector<HTMLElement>("[aria-label=Cancel]")!.click());
    assert.deepEqual(phone.went, ["dismissTo /settings"]);
  });
});
