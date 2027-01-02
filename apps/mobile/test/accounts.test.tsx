import { BRAND_MARK, generate } from "@reslope/client";
import { Platform } from "react-native";
import { phonePalette } from "../src/theme.ts";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { accountsNow, closeLeft, comeBack, fetchFor, loadAccounts, openLibrary, serverRelease, signInTo, signOut, useAccounts } from "../src/accounts.ts";
import { DrawerHost } from "../src/parts/drawer.tsx";
import AccountPage from "../src/app/account/[id].tsx";
import AddServer from "../src/app/add-server.tsx";
import Start from "../src/app/index.tsx";
import SettingsPage from "../src/app/settings.tsx";
import Welcome from "../src/app/welcome.tsx";
import { checkServer, connections, dropUnnamedSecrets, requests } from "../src/connections.ts";
import { DataProvider } from "../src/data.ts";
import { sampleData } from "../src/samples/data.ts";
import { setAllowsHttp, useAllowsHttp } from "../src/settings.ts";

const looks = new Map<string, object>();
const platform = Platform.OS;
const team = { baseUrl: "https://team.example.test", allowInsecureHttp: false, name: "Team" };
const studio = { baseUrl: "https://studio.example.test", allowInsecureHttp: false, name: "Studio" };
const plain = { baseUrl: "http://10.0.4.12", allowInsecureHttp: true, name: "Depot" };

interface Asked { origin: string; path: string; headers: Headers; body: string }
let asked: Asked[];
/** Addresses that the browser opened, and who approves there. */
let opened: URL[], person: string;
/** Servers that do not answer, and "server person" for everybody whose sign-in has ended there. */
let away: Set<string>, ended: Set<string>;
/** Holds back the answers to requests for these paths. */
let held: Record<string, Promise<void>>;

/** Servers where everybody can sign in. A token, a code and a session are the person's name. */
function answer({ origin, path, headers, body }: Asked) {
  const json = (value: object, more = {}, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", ...more } });
  if (path === "/oauth/token") {
    const fields = new URLSearchParams(body), name = fields.get("code") ?? fields.get("refresh_token");
    if (fields.has("code")) ended.delete(`${origin} ${name}`);
    return ended.has(`${origin} ${name}`) ? json({ error: "invalid_grant" }, {}, 400) : json({ access_token: name, refresh_token: name, expires_in: 3600 });
  }
  if (path === "/oauth/revoke") return json({});
  if (path === "/api/v1/instance") return json({ displayName: "Team", ...looks.get(origin), signInEnabled: true, apiVersions: ["1"], release: "0.3.5", features: ["app-session", "app-sign-in-phone", "preview-address"] });
  const known = headers.get("authorization")?.slice(7) ?? headers.get("cookie")?.split("=")[1], name = ended.has(`${origin} ${known}`) ? undefined : known;
  if (!name && path !== "/api/v1/auth/me") return json({ code: "session_ended" }, { "reslope-account": headers.get("reslope-account") ?? "" }, 401);
  if (path === "/api/v1/auth/app-session") return json({ account: { id: name }, expiresAt: Date.now() + 1e6 }, { "set-cookie": `${origin.startsWith("https") ? "__Host-" : ""}reslope_session=${name}; Path=/` });
  if (path === "/api/v1/auth/me") return json({ user: name ? { id: name, email: `${name}@example.test`, displayName: name } : null });
  return json({ of: name }, { "reslope-account": headers.get("reslope-account") });
}

const real = phone.fetch;
beforeEach(() => {
  [asked, opened, person, held, away, ended] = [[], [], "alex", {}, new Set(), new Set()];
  phone.went.length = 0;
  phone.fetch = async (address, init) => {
    const { origin, pathname } = new URL(address), request = { origin, path: pathname, headers: new Headers(init.headers), body: String(init.body ?? "") };
    asked.push(request);
    await held[pathname];
    if (away.has(origin)) throw new Error("No route");
    return answer(request);
  };
  phone.browser = async (address, to) => {
    const url = new URL(address), back = url.searchParams.get("return_to");
    opened.push(url);
    const { searchParams } = back ? new URL(back, url) : url;
    return { type: "success", url: `${to}?${new URLSearchParams({ state: searchParams.get("state")!, iss: url.origin, code: person })}` };
  };
});
afterEach(async () => {
  Platform.OS = platform;
  looks.clear();
  phone.full = phone.locked = false;
  phone.files.delete("documents/servers.json.new");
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
const expired = () => accountsNow()!.libraries.map(each => each.expired);
/** Long enough for every answer that nobody waits for. */
const settled = () => new Promise(done => setTimeout(done, 20));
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

  it("has its server's name from the first time it is saved, and later the one that the phone has for it", async () => {
    const lists: string[] = [], { set } = phone.files;
    phone.files.set = function (name, text) { if (name.includes("servers.json")) lists.push(text); return set.call(this, name, text); };
    let alex;
    try { alex = await add(team, "alex"); } finally { phone.files.set = set; }
    const labels = lists.map(text => JSON.parse(text).connections.map(({ label }: { label: string }) => label));
    assert.ok(labels.length);
    assert.deepEqual(new Set(labels.flat()), new Set(["Team"]));
    await connections.rename(alex, "Mine");
    await loadAccounts();
    await add(team, "alex");
    assert.deepEqual(await signInTo(team, alex).open(), { ok: true });
    assert.deepEqual([listed(), (await connections.list()).map(({ label }) => label)], [["Mine alex@example.test"], ["Mine"]]);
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

  it("asks for a new sign-in only where the secrets are gone", async () => {
    await add(team, "alex");
    const sam = await add(studio, "sam");
    phone.secrets.delete(`tokens.${sam}`);
    await loadAccounts();
    assert.deepEqual([expired(), current()], [[false, true], "Studio sam@example.test"]);
  });

  it("asks nobody to sign in while the phone cannot read the secrets", async () => {
    await add(team, "alex");
    phone.locked = true;
    await loadAccounts();
    await settled();
    assert.deepEqual([expired(), current()], [[false], "Team alex@example.test"]);
  });

  it("does not take a list that it cannot read for an empty one, and reads it when the person comes back", async () => {
    await add(team, "alex");
    const { list } = connections;
    connections.list = async () => { throw new Error("The phone is locked"); };
    try { await loadAccounts(); } finally { connections.list = list; }
    assert.deepEqual(accountsNow(), { libraries: [], unreadable: "now" });
    comeBack();
    await settled();
    assert.equal(current(), "Team alex@example.test");
  });

  it("knows a list of a newer version of the app", async () => {
    const name = "documents/servers.json", before = phone.files.get(name)!;
    phone.files.set(name, JSON.stringify({ version: 2, connections: [] }));
    try { await loadAccounts(); } finally { phone.files.set(name, before); }
    assert.equal(accountsNow()!.unreadable, "newer");
  });

  it("shows after a sign-in everybody whom the phone has kept", async () => {
    await add(team, "alex");
    await connections.add({ ...studio, label: "Studio", account: { subject: "sam", email: "sam@example.test" } }, { accessToken: "sam", refreshToken: "sam" });
    assert.equal(listed().length, 1);
    await add(team, "alex");
    assert.deepEqual(listed(), ["Team alex@example.test", "Studio sam@example.test"]);
  });

  for (const [where, second] of [["the same server", team], ["two servers", studio]] as const) {
    it(`gives a late answer only to the account that asked, on ${where}`, async () => {
      const alex = await add(team, "alex"), sam = await add(second, "sam");
      openLibrary(alex);
      const late = Promise.withResolvers<void>();
      held = { "/api/v1/late": late.promise };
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
      const attempt = signInTo(server), { add } = connections;
      connections.add = async (...all) => { const saved = await add(...all); attempt.cancel(); return saved; };
      try { assert.deepEqual(await attempt.open(), { ok: true }); } finally { connections.add = add; }
    };
    await late(studio);
    assert.deepEqual([listed().length, accountsNow()!.current!.id, accountsNow()!.arrival], [2, alex, arrival]);
    assert.equal((await connections.current())!.id, alex);
    // Without another library there is nothing to stay with.
    for (const { id } of await connections.list()) await connections.remove(id);
    await loadAccounts();
    await late(studio);
    assert.equal(current(), "Studio alex@example.test");
  });
});

describe("secrets that no connection names", () => {
  const place = "documents/servers.json";
  /** Secrets from an earlier run of the app. */
  const left = (...ids: string[]) => {
    const all = ids.flatMap(id => [`tokens.${id}`, `session.${id}`]);
    for (const name of all) phone.secrets.set(name, { value: "null" });
    phone.secrets.set("names", { value: JSON.stringify([...JSON.parse(phone.secrets.get("names")?.value ?? "[]"), ...all]) });
  };
  const kept = (id: string) => ["tokens", "session"].filter(kind => phone.secrets.has(`${kind}.${id}`)).length;
  const clear = () => {
    phone.files.delete(place);
    phone.secrets.clear();
  };
  beforeEach(clear);
  afterEach(clear);

  it("go when the app starts, and all others stay", async () => {
    const alex = await add(team, "alex");
    await settled();
    left("gone", "sam");
    const list = JSON.parse(phone.files.get(place)!);
    list.connections.push({ ...list.connections[0], id: "sam" });
    phone.files.set(place, JSON.stringify(list));
    await loadAccounts();
    await settled();
    assert.deepEqual([kept("gone"), kept("sam"), kept(alex)], [0, 2, 2]);
    assert.deepEqual(JSON.parse(phone.secrets.get("names")!.value).sort(), [`session.${alex}`, "session.sam", `tokens.${alex}`, "tokens.sam"].sort());
  });

  it("stay while there is no list, and go at a start that has one", async () => {
    left("gone");
    await loadAccounts();
    await settled();
    assert.equal(kept("gone"), 2);
    await add(team, "alex");
    await loadAccounts();
    await settled();
    assert.equal(kept("gone"), 0);
  });

  it("stay while the phone may not read its files, although it can open its secure store", async () => {
    await add(team, "alex");
    // An account from an earlier run of the app.
    phone.files.set(place, phone.files.get(place)!.replaceAll(accountsNow()!.current!.id, "sam"));
    left("sam", "gone");
    phone.unreadable = true;
    try {
      await loadAccounts();
      await settled();
    } finally { phone.unreadable = false; }
    assert.deepEqual([kept("sam"), kept("gone")], [2, 2]);
    await loadAccounts();
    await settled();
    assert.deepEqual([kept("sam"), kept("gone")], [2, 0]);
  });

  it("go at the next start if the deletion broke off in the middle", async () => {
    await add(team, "alex");
    left("gone");
    const { delete: remove } = phone.secrets;
    phone.secrets.delete = function (name) { if (name === "session.gone") throw new Error("The app was ended"); return remove.call(this, name); };
    try {
      await loadAccounts();
      await settled();
    } finally { phone.secrets.delete = remove; }
    assert.equal(kept("gone"), 1);
    await loadAccounts();
    await settled();
    assert.deepEqual([kept("gone"), phone.secrets.get("names")!.value.includes("gone")], [0, false]);
  });

  it("stay while the list is damaged in any part, or of a newer version", async () => {
    left("alex", "sam");
    const row = { id: "alex", baseUrl: team.baseUrl, account: {}, label: "Team", createdAt: 1, updatedAt: 1 };
    const whole = JSON.stringify({ version: 1, currentId: "alex", connections: [row] });
    for (const list of ["", "null", "[]", "{}", whole.slice(0, -1), JSON.stringify({ version: 1 }), JSON.stringify({ connections: [row] }), JSON.stringify({ version: 2, connections: [row] }),
      ...[null, {}, { ...row, id: 1 }, { ...row, id: "" }, { ...row, id: "tokens.sam" }, { ...row, id: "bo", baseUrl: 5 }, row, "sam"].map(bad => JSON.stringify({ version: 1, currentId: "alex", connections: [row, bad] })), JSON.stringify({ version: 1, currentId: "bo", connections: [row] })]) {
      phone.files.set(place, list);
      await loadAccounts();
      await settled();
      assert.deepEqual([kept("alex"), kept("sam")], [2, 2], list);
    }
    phone.files.set(place, whole);
    await loadAccounts();
    await settled();
    assert.deepEqual([kept("alex"), kept("sam")], [2, 0]);
  });

  it("stay while the phone cannot open its secure store, and go at the next start", async () => {
    await add(team, "alex");
    left("gone");
    phone.locked = true;
    await loadAccounts();
    await settled();
    assert.equal(kept("gone"), 2);
    phone.locked = false;
    await loadAccounts();
    await settled();
    assert.equal(kept("gone"), 0);
  });

  it("are never those of a sign-in that is being saved", async () => {
    await add(team, "sam");
    const { set } = phone.secrets;
    let tidied: Promise<void> | undefined;
    // The tokens are written and the list does not name them yet.
    phone.secrets.set = function (name, value) { set.call(this, name, value); if (name.startsWith("tokens.")) tidied ??= dropUnnamedSecrets(); return this; };
    let alex;
    try { alex = await add(team, "alex"); } finally { phone.secrets.set = set; }
    assert.ok(tidied);
    await tidied;
    await loadAccounts();
    assert.deepEqual([expired(), kept(alex) > 0], [[false, false], true]);
  });
});

describe("signing out", () => {
  it("checks saved looks and forgets one only with the last account on that server", async () => {
    const alex = await add(team, "alex"), sam = await add(team, "sam");
    await settled();
    away.add(team.baseUrl);
    const file = "documents/looks.json";
    phone.files.set(file, JSON.stringify({
      [team.baseUrl]: { color: "#123a56", theme: "constructor", mark: "<svg>", css: "body{}" },
      [studio.baseUrl]: { theme: "warm" },
    }));
    await loadAccounts();
    assert.deepEqual([...accountsNow()!.looks!], [[team.baseUrl, { color: "#123a56" }]]);
    assert.equal(await signOut(sam), true);
    assert.deepEqual(accountsNow()!.looks?.get(team.baseUrl), { color: "#123a56" });
    assert.equal(await signOut(alex), true);
    assert.equal(phone.files.get(file), "{}");
  });

  const secretsOf = (id: string) => [...phone.secrets.keys()].filter(name => name.endsWith(id));
  const revoked = () => asked.filter(({ path }) => path === "/oauth/revoke").map(({ origin, body }) => `${origin} ${new URLSearchParams(body).get("token")}`);

  for (const [where, second] of [["the same server", team], ["another server", studio]] as const) {
    it(`takes one account off the phone and leaves the one on ${where} alone`, async () => {
      const alex = await add(team, "alex"), sam = await add(second, "sam");
      for (const [id, { baseUrl }] of [[alex, team], [sam, second]] as const) await fetchFor(id)(`${baseUrl}/api/v1/feed`);
      const late = Promise.withResolvers<void>();
      held = { "/api/v1/late": late.promise };
      const [mine, other] = [fetchFor(sam)(`${second.baseUrl}/api/v1/late`), fetchFor(alex)(`${team.baseUrl}/api/v1/late`)];
      const refused = assert.rejects(mine, /signed-out/), kept = secretsOf(alex).map(name => [name, phone.secrets.get(name)]);
      await settled();
      assert.equal(secretsOf(sam).length, 2);

      assert.equal(await signOut(sam), true);
      await refused;
      assert.deepEqual([listed(), current(), expired()], [["Team alex@example.test"], "Team alex@example.test", [false]]);
      assert.deepEqual(accountsNow()!.left, { name: second === team ? "Team, sam@example.test" : "Studio", baseUrl: second.baseUrl, confirmed: true });
      assert.deepEqual([secretsOf(sam), revoked()], [[], [`${second.baseUrl} sam`]]);
      assert.deepEqual((await connections.list()).map(({ id }) => id), [alex]);
      assert.doesNotMatch([...phone.files.values()].join(), /sam/);
      assert.deepEqual(secretsOf(alex).map(name => [name, phone.secrets.get(name)]), kept);
      late.resolve();
      assert.equal((await (await other).json()).of, "alex");
      const before = asked.length;
      await assert.rejects(fetchFor(sam)(`${second.baseUrl}/api/v1/feed`), /signed-out/);
      assert.equal(asked.slice(before).some(({ path }) => path === "/api/v1/feed"), false);
      await loadAccounts();
      assert.equal(current(), "Team alex@example.test");
    });
  }

  it("stays with the library on the screen when another one goes", async () => {
    const alex = await add(team, "alex");
    await add(studio, "sam");
    const shown = accountsNow()!;
    await signOut(alex);
    assert.deepEqual([accountsNow()!.current, accountsNow()!.arrival], [shown.current, shown.arrival]);
    closeLeft();
    assert.equal(accountsNow()!.left, undefined);
  });

  for (const [why, server] of [["without a connection", team], ["with http switched off", plain]] as const) {
    it(`removes everything from the phone ${why}, and does not claim that the server knows`, async () => {
      setAllowsHttp(true);
      const id = await add(server, "alex");
      await fetchFor(id)(`${server.baseUrl}/api/v1/feed`);
      if (server === plain) setAllowsHttp(false); else away.add(server.baseUrl);
      const before = asked.length;
      assert.equal(await signOut(id), true);
      if (server === plain) assert.equal(asked.length, before);
      assert.deepEqual([accountsNow()!.libraries, accountsNow()!.current, accountsNow()!.left?.confirmed], [[], undefined, false]);
      assert.deepEqual([secretsOf(id), await connections.list()], [[], []]);
    });
  }

  for (const [why, break_] of [["the secrets", () => { phone.locked = true; }], ["the list", () => { phone.full = true; }]] as const) {
    it(`says so if the phone cannot delete ${why}, and can be tried again`, async () => {
      const id = await add(team, "alex");
      await settled();
      break_();
      assert.equal(await signOut(id), false);
      assert.deepEqual([listed(), accountsNow()!.left], [["Team alex@example.test"], undefined]);
      phone.locked = phone.full = false;
      assert.equal(await signOut(id), true);
      assert.deepEqual([secretsOf(id), await connections.list(), listed()], [[], [], []]);
    });
  }

  it("happens once for two presses", async () => {
    const id = await add(team, "alex");
    assert.deepEqual(await Promise.all([signOut(id), signOut(id)]), [true, true]);
    assert.equal(revoked().length, 1);
  });

  it("ends a sign-in again that is still going on, also on the server", async () => {
    const id = await add(team, "alex");
    await settled();
    const [token, revoke] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    held = { "/oauth/token": token.promise, "/oauth/revoke": revoke.promise };
    const again = signInTo(team, id).open(), { remove } = connections;
    // Time enough to write new tokens after the old ones are gone and before the account is.
    connections.remove = async gone => { await settled(); return remove(gone); };
    try {
      await settled();
      const out = signOut(id);
      token.resolve();
      await settled();
      revoke.resolve();
      assert.deepEqual([(await again).ok, await out], [false, true]);
    } finally { connections.remove = remove; }
    assert.deepEqual([secretsOf(id), await connections.list(), listed(), revoked().length], [[], [], [], 2]);
  });

  for (const [why, again] of [["a sign-in again", true], ["adding the same account", false]] as const) {
    it(`does not bring the account back with ${why} that has just been saved`, async () => {
      const id = await add(team, "alex"), { list, replaceTokens } = connections;
      // The new tokens are saved, and the account is off the phone before the app has read the list.
      connections.replaceTokens = async (...all) => {
        connections.list = async () => { connections.list = list; await signOut(id); return list(); };
        return replaceTokens(...all);
      };
      try { assert.deepEqual(await signInTo(team, again ? id : undefined).open(), { ok: false, reason: "signed-out" }); } finally { Object.assign(connections, { list, replaceTokens }); }
      assert.deepEqual([listed(), accountsNow()!.current, accountsNow()!.left?.name], [[], undefined, "Team"]);
    });
  }

  it("does not ask for a new sign-in while it goes on", async () => {
    const id = await add(team, "alex");
    await settled();
    const revoke = Promise.withResolvers<void>();
    held = { "/oauth/revoke": revoke.promise, "/api/v1/late": revoke.promise };
    const refused = assert.rejects(fetchFor(id)(`${team.baseUrl}/api/v1/late`), /signed-out/), out = signOut(id);
    await refused;
    assert.deepEqual(expired(), [false]);
    revoke.resolve();
    await out;
  });

  it("does not say it is done while the session is still on the phone", async () => {
    const id = await add(team, "alex");
    await settled();
    const { secrets } = phone;
    secrets.delete = name => { if (name.startsWith("session.")) throw new Error("Not now"); return Map.prototype.delete.call(secrets, name); };
    try { assert.equal(await signOut(id), false); } finally { Reflect.deleteProperty(secrets, "delete"); }
    assert.deepEqual([listed(), expired(), secretsOf(id)], [["Team alex@example.test"], [true], [`session.${id}`]]);
    assert.equal(await signOut(id), true);
    assert.deepEqual([secretsOf(id), listed()], [[], []]);
  });
});

describe("a sign-in that has ended", () => {
  /** The tokens were renewed so long ago that the app asks for new ones. */
  const age = (id: string) => {
    const kept = phone.secrets.get(`tokens.${id}`)!, secret = JSON.parse(kept.value);
    secret.tokens.expiresAt = Date.now() - 8 * 86_400_000;
    phone.secrets.set(`tokens.${id}`, { ...kept, value: JSON.stringify(secret) });
  };

  it("shows after any request that finds it out, and only for that account", async () => {
    const alex = await add(team, "alex");
    await add(team, "sam");
    await settled();
    ended.add(`${team.baseUrl} alex`);
    await assert.rejects(fetchFor(alex)(`${team.baseUrl}/api/v1/feed`), /signed-out/);
    assert.deepEqual([expired(), current()], [[true, false], "Team sam@example.test"]);
  });

  it("shows when the library is opened", async () => {
    const alex = await add(team, "alex");
    await add(studio, "alex");
    await settled();
    ended.add(`${team.baseUrl} alex`);
    openLibrary(alex);
    await settled();
    assert.equal(accountsNow()!.current!.expired, true);
  });

  it("shows at the start for every account, and again after a day, but not without an answer", async t => {
    const alex = await add(team, "alex"), sam = await add(studio, "sam");
    await settled();
    age(alex);
    age(sam);
    ended.add(`${team.baseUrl} alex`).add(`${studio.baseUrl} sam`);
    away.add(studio.baseUrl).add(team.baseUrl);
    await loadAccounts();
    await settled();
    assert.deepEqual(expired(), [false, false]);
    away.delete(team.baseUrl);
    await loadAccounts();
    await settled();
    assert.deepEqual(expired(), [true, false]);

    away.clear();
    comeBack();
    await settled();
    assert.deepEqual(expired(), [true, false]);
    const now = Date.now() + 86_400_000;
    t.mock.method(Date, "now", () => now);
    comeBack();
    await settled();
    assert.deepEqual(expired(), [true, true]);
  });

  for (const [why, body, type] of [["an error of the server", "{}", "application/json"], ["an error page", "<h1>Bad gateway</h1>", "text/html"], ["locked secrets", "", ""]]) {
    it(`does not follow from ${why}`, async () => {
      const id = await add(team, "alex");
      await settled();
      age(id);
      if (body) phone.fetch = async () => new Response(body, { status: 500, headers: { "content-type": type } });
      else phone.locked = true;
      await loadAccounts();
      await fetchFor(id)(`${team.baseUrl}/api/v1/feed`).catch(() => {});
      await settled();
      assert.deepEqual(expired(), [false]);
    });
  }

  it("is over after signing in again to exactly that account, which stays where it was", async () => {
    const alex = await add(team, "alex"), sam = await add(team, "sam");
    openLibrary(alex);
    await settled();
    ended.add(`${team.baseUrl} alex`);
    await fetchFor(alex)(`${team.baseUrl}/api/v1/feed`).catch(() => {});
    const attempt = signInTo(team, alex);
    person = "sam";
    const wrong = await attempt.open();
    assert.equal(!wrong.ok && wrong.reason, "wrong-account");
    assert.deepEqual([expired(), (await connections.readTokens(sam))!.accessToken], [[true, false], "sam"]);
    person = "alex";
    assert.deepEqual(await attempt.open(), { ok: true });
    // The first try takes the account that the browser knows. After a wrong one, the server asks which.
    assert.deepEqual(opened.slice(-2).map(({ pathname }) => pathname), ["/oauth/authorize", "/api/auth/login"]);
    assert.notEqual(...opened.slice(-2).map(url => /state(?:=|%3D)([\w-]+)/.exec(url.href)![1]) as [string, string]);
    assert.deepEqual([expired(), accountsNow()!.current!.id], [[false, false], alex]);
    assert.equal((await (await fetchFor(alex)(`${team.baseUrl}/api/v1/feed`)).json()).of, "alex");
  });

  it("is not reported by an answer from before the new sign-in", async () => {
    const id = await add(team, "alex");
    await settled();
    ended.add(`${team.baseUrl} alex`);
    const late = Promise.withResolvers<void>(), { fetchFor: real } = requests;
    // The answer comes from the server in time and reaches the screen's request only later.
    requests.fetchFor = (...all) => async (...request) => { try { return await real(...all)(...request); } catch (error) { await late.promise; throw error; } };
    try {
      const old = fetchFor(id)(`${team.baseUrl}/api/v1/feed`).catch(() => {});
      await settled();
      requests.fetchFor = real;
      await signInTo(team, id).open();
      late.resolve();
      await old;
    } finally { requests.fetchFor = real; }
    assert.deepEqual(expired(), [false]);
  });
});

describe("the pages", () => {
  let root: Root, kept = 0;
  const pages = { "/": Start, "/welcome": Welcome, "/settings": SettingsPage, "/add-server": AddServer, "/account": AccountPage };
  function App({ at }: { at: keyof typeof pages }) {
    const accounts = useAccounts(), allowsHttp = useAllowsHttp(), Page = pages[at];
    const openInBrowser = (baseUrl: string, page = "") => { phone.went.push(`browser ${baseUrl}${page}`); };
    return accounts && <DataProvider value={{ ...sampleData, readArtifacts: (library, ...rest) => sampleData.readArtifacts({ ...library, id: library.name.toLowerCase() }, ...rest), copies: { ...sampleData.copies, count: () => kept }, checkServer, signIn: signInTo, signOut, closeLeft, serverRelease, readAccounts: () => void loadAccounts(), openInBrowser, accounts, openLibrary, allowsHttp, setAllowsHttp }}>{at === "/" ? <DrawerHost><Page /></DrawerHost> : <Page />}</DataProvider>;
  }
  const draw = (at: keyof typeof pages = "/") => act(async () => root.render(<App key={at} at={at} />));
  const text = () => document.body.textContent!;
  const button = (start: string) => [...document.querySelectorAll<HTMLElement>("button, [role=button]")].find(each => each.textContent!.startsWith(start))!;
  const press = (start: string) => act(async () => button(start).click());
  const openDrawer = async () => act(async () => { document.querySelector<HTMLElement>('[aria-label^="Open sidebar"]')!.click(); });
  const tapInDrawer = (start: string) => act(async () => {
    const chosen = [...document.querySelectorAll<HTMLElement>("nav [role=button]")].find(each => !each.closest("[aria-hidden=true]") && each.getAttribute("aria-label")?.startsWith(start));
    assert.ok(chosen, start);
    chosen.click();
    await settled();
  });

  beforeEach(() => { root = createRoot(document.body.appendChild(document.createElement("main"))); });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
  });

  for (const system of ["ios", "android"] as const) it(`keeps a look per server on ${system}, switches both ways and starts offline`, async () => {
    Platform.OS = system;
    const navy = { color: "#123a56", theme: "warm", mark: "M2 4h20L12 22Z" } as const;
    const rose = { color: "#e45775", theme: "cool", mark: "M12 1L23 12L12 23L1 12Z" } as const;
    const check = (look: Partial<typeof navy | typeof rose>) => {
      const palette = phonePalette(look, system);
      assert.deepEqual(theme.variables, palette);
      assert.deepEqual(generate({ accent: look.color, theme: look.theme }).contrastFailures, []);
      for (const mode of ["light", "dark"] as const) {
        assert.notEqual(palette[mode]["--color-grouped"], phonePalette(look, system === "ios" ? "android" : "ios")[mode]["--color-grouped"]);
        assert.match(palette[mode]["--color-accent-subtle"]!, / \/ \d+%\)$/);
        assert.ok(Object.values(palette[mode]).every(color => /^oklch\(|^#/.test(color)));
      }
    };
    looks.set(team.baseUrl, { ...navy, css: "body{}" });
    looks.set(studio.baseUrl, rose);
    const one = await add(team, "alex"), two = await add(studio, "alex");
    await settled();
    const currentLook = () => accountsNow()!.looks?.get(accountsNow()!.current!.baseUrl);
    assert.deepEqual(currentLook(), rose);
    away.add(team.baseUrl);
    away.add(studio.baseUrl);
    await draw();
    check(rose);
    await act(async () => openLibrary(one));
    assert.deepEqual(currentLook(), navy);
    check(navy);
    const button = () => [...document.querySelectorAll('button[aria-label^="Open sidebar"] svg path')].map(path => path.getAttribute("d"));
    assert.deepEqual(button(), [navy.mark]);
    await act(async () => openLibrary(two));
    check(rose);
    assert.deepEqual(button(), [rose.mark]);
    assert.deepEqual(currentLook(), rose);
    await act(async () => { await settled(); await loadAccounts(); });
    assert.deepEqual(currentLook(), rose);
    check(rose);
    await draw("/settings");
    check({});
    assert.deepEqual([...document.querySelectorAll("svg path")].map(path => path.getAttribute("d")), [navy.mark, rose.mark]);
    await act(async () => {
      away.clear();
      looks.clear();
      looks.set(team.baseUrl, { color: "bad", theme: "dark", mark: "<svg>" });
      await loadAccounts();
      await settled();
    });
    assert.equal(currentLook(), undefined);
    assert.equal(accountsNow()!.looks?.get(team.baseUrl), undefined);
    const ours = (BRAND_MARK as readonly { path: string }[]).map(({ path }) => path);
    assert.deepEqual([...document.querySelectorAll("svg path")].map(path => path.getAttribute("d")), [...ours, ...ours]);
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
    await press("Continue");
    await act(async () => { while (!accountsNow()!.current) await new Promise(done => setTimeout(done, 5)); });
    assert.deepEqual(phone.went, ["redirect /"]);
    await draw();
    assert.match(text(), /Signed in to Team/);
  });

  it("has the person and Settings in the menu of one library", async () => {
    await add(team, "alex");
    await draw();
    assert.equal(document.querySelector("nav"), null);
    await openDrawer();
    await tapInDrawer("Settings");
    assert.equal(document.querySelector("nav"), null);
    await openDrawer();
    await tapInDrawer("Team, alex@example.test");
    assert.deepEqual(phone.went, ["navigate /settings", `navigate /account/${accountsNow()!.current!.id}`]);
  });

  it("reserves the whole account carousel for swiping, leaving the rest of the drawer free to close", async () => {
    await add(studio, "alex");
    await add(team, "alex");
    await draw();
    await openDrawer();
    for (const name of ["Team", "Studio"]) {
      const carousel = document.querySelector("nav [data-drawer-carousel]");
      assert.ok(carousel);
      assert.ok(carousel.querySelector(`[aria-label^="${name},"]`));
      assert.equal(carousel.querySelectorAll('nav [role=switch]').length, 2);
      assert.ok(document.querySelector('nav [aria-label="All artifacts"]'));
      assert.ok(!carousel.querySelector('[aria-label="All artifacts"]'));
      if (name === "Team") await tapInDrawer("Studio, alex@example.test");
    }
    assert.equal(accountsNow()!.current!.name, "Studio");
  });

  it("keeps the drawer open across accounts and replaces its pins", async () => {
    await add(studio, "alex");
    await add(team, "alex");
    await add(team, "sam");
    await draw();
    assert.match(text(), /Signed in to Team/);
    await openDrawer();
    const pins = () => document.querySelector("nav")!.textContent!;
    assert.match(pins(), /Q3 revenue review/);
    const accounts = [...document.querySelectorAll<HTMLElement>('nav nav [role=switch]')];
    assert.deepEqual(accounts.map(each => each.getAttribute("aria-checked")), ["false", "false", "true"]);
    await act(async () => { accounts[0]!.click(); await settled(); });
    assert.equal(accountsNow()!.current!.name, "Studio");
    assert.match(pins(), /Spring window display/);
    assert.doesNotMatch(pins(), /Q3 revenue review/);
    assert.doesNotMatch(text(), /Signed in/);
    await tapInDrawer("Team, alex@example.test");
    await tapInDrawer("Team, sam@example.test");
    assert.equal(accountsNow()!.current!.email, "sam@example.test");
    assert.doesNotMatch(text(), /Signed in/);
    assert.ok(document.querySelector("nav"));
  });

  it("says it again when the person signs in to the open library again", async () => {
    await add(team, "alex");
    await draw();
    const nodes = () => document.querySelector("[role=heading]");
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
    await openDrawer();
    await tapInDrawer("Team, alex@example.test");
    assert.doesNotMatch(text(), /isn’t encrypted/);
    assert.equal(current(), "Team alex@example.test");
  });

  it("lists the accounts in Settings, each leading to its page, and tells equal ones apart by address", async () => {
    const alex = await add(team, "alex");
    await add({ ...studio, name: "Team" }, "alex");
    await add(studio, "sam");
    await draw("/settings");
    for (const part of ["Servers", "Teamteam.example.test", "Teamstudio.example.test", "Studiosam@example.test", "Reslope 1.2.3 (16)"]) assert.ok(text().includes(part), part);
    await press("Team");
    assert.deepEqual(phone.went.splice(0), [`navigate /account/${alex}`]);
    await press("Allow");
    assert.equal(button("Allow").getAttribute("aria-checked"), "true");
    await press("Add server");
    assert.deepEqual(phone.went, ["navigate /add-server"]);
  });

  it("offers help and a way to report a problem without any account, and says where they open", async () => {
    await draw("/settings");
    await press("Help");
    await press("Report a problem");
    assert.deepEqual(phone.went, ["browser https://github.com/puroman/reslope/blob/main/docs/PHONE.md", "browser https://github.com/puroman/reslope/issues/new"]);
    assert.deepEqual(["Help", "Report a problem"].map(name => button(name).getAttribute("aria-description")), ["Opens in your browser", "Opens in your browser"]);
  });

  it("adds a server from beside the account and returns to the library on cancel", async () => {
    await add(team, "alex");
    await draw();
    await openDrawer();
    const list = document.querySelector("nav nav")!;
    assert.equal(list.querySelector('[role=switch]')!.getAttribute("aria-checked"), "true");
    await press("Add server");
    assert.equal(document.querySelector("nav"), null);
    assert.deepEqual(phone.went.splice(0), ["navigate /add-server?from=library"]);
    window.history.replaceState(null, "", "/?from=library");
    try {
      await draw("/add-server");
      await act(async () => document.querySelector<HTMLElement>("[aria-label=Cancel]")!.click());
      assert.deepEqual(phone.went, ["dismissTo /"]);
    } finally { window.history.replaceState(null, "", "/"); }
  });

  it("leaves Add server for Settings", async () => {
    await add(team, "alex");
    await draw("/add-server");
    await act(async () => document.querySelector<HTMLElement>("[aria-label=Cancel]")!.click());
    assert.deepEqual(phone.went, ["dismissTo /settings"]);
  });

  const page = async (id: string) => { window.history.replaceState(null, "", `?id=${id}`); await draw("/account"); };

  it("shows an account with its server's release, and opens only the saved address in the browser", async () => {
    await page(await add(team, "alex"));
    await act(settled);
    for (const part of ["alex@example.test", "Addressteam.example.test", "VersionReslope 0.3.5"]) assert.ok(text().includes(part), part);
    await press("Open in browser");
    assert.deepEqual(phone.went, ["browser https://team.example.test"]);
  });

  it("asks before it signs out, and then says on the next page that it is done", async () => {
    await add(studio, "sam");
    const alex = await add(team, "alex");
    await page(alex);
    await press("Sign out");
    assert.match(text(), /Sign out of Team\?Your artifacts stay on the server\.CancelSign out/);
    await press("Cancel");
    assert.equal(listed().length, 2);
    await press("Sign out");
    await act(async () => { document.querySelector<HTMLElement>("[role=alertdialog] button:last-child")!.click(); await settled(); });
    assert.deepEqual([phone.went, listed()], [["dismissTo /"], ["Studio sam@example.test"]]);
    await draw("/");
    assert.match(text(), /Signed out of Team/);
    await act(async () => closeLeft());
    assert.doesNotMatch(text(), /Signed out/);
  });

  it("says on the first screen what to do if the server did not confirm it", async () => {
    const alex = await add(team, "alex");
    away.add(team.baseUrl);
    await signOut(alex);
    await draw("/welcome");
    assert.match(text(), /Open your library.*Signed out of TeamThis phone is signed out, but the app couldn’t tell the server/);
    await press("Open in browser");
    assert.deepEqual(phone.went, ["browser https://team.example.test/account?tab=connections"]);
    assert.doesNotMatch(text(), /Signed out/);
  });

  it("says whose library it was if another one has the same name", async () => {
    const alex = await add(team, "alex"), sam = await add(team, "sam");
    await add({ ...studio, name: "Team" }, "sam");
    await signOut(alex);
    await draw("/");
    assert.match(text(), /Signed out of Team, alex@example\.test/);
    // The same person is still in the other Team, and the server does not answer.
    away.add(team.baseUrl);
    await act(async () => { await signOut(sam); });
    assert.match(text(), /Signed out of Team, team\.example\.testThis phone is signed out/);
  });

  it("says only the library's name if no other one has it", async () => {
    const alex = await add(team, "alex");
    await add(studio, "alex");
    await signOut(alex);
    assert.equal(accountsNow()!.left!.name, "Team");
    away.add(studio.baseUrl);
    await signOut(accountsNow()!.current!.id);
    assert.equal(accountsNow()!.left!.name, "Studio");
  });

  it("stays on the account's page if the phone could not delete it", async () => {
    const alex = await add(team, "alex");
    await page(alex);
    await act(settled);
    phone.full = true;
    await press("Sign out");
    await act(async () => { document.querySelector<HTMLElement>("[role=alertdialog] button:last-child")!.click(); await settled(); });
    assert.match(text(), /couldn’t remove Team/);
    assert.deepEqual(phone.went, []);
  });

  it("says how many copies go with the sign-out", async () => {
    await page(await add(team, "alex"));
    for (const [count, says] of [[1, "1 offline copy will be deleted from this phone."], [6, "6 offline copies will be deleted from this phone."]] as const) {
      kept = count;
      await page(accountsNow()!.current!.id);
      await press("Sign out");
      assert.ok(text().includes(`Sign out of Team?${says}`), text());
      await press("Cancel");
    }
    kept = 0;
  });

  it("says that the copies went with an ended sign-in, but not of those that are still there", async () => {
    const alex = await add(team, "alex");
    await settled();
    ended.add(`${team.baseUrl} alex`);
    await act(async () => { await fetchFor(alex)(`${team.baseUrl}/api/v1/feed`).catch(() => {}); });
    await draw();
    assert.match(text(), /Your session has expired\. Any offline copies were removed\./);
    kept = 2;
    await draw();
    kept = 0;
    assert.match(text(), /Your session has expired\.(?! Any)/);
  });

  it("leads from an ended sign-in back into the library, from the page and from the menu", async () => {
    const alex = await add(team, "alex");
    for (const from of ["Sign in", "Sign in again"]) {
      await act(settled);
      ended.add(`${team.baseUrl} alex`);
      await act(async () => { await fetchFor(alex)(`${team.baseUrl}/api/v1/feed`).catch(() => {}); });
      await draw();
      assert.match(text(), /Sign in to Team againYour session has expired\./);
      if (from === "Sign in again") { await openDrawer(); await tapInDrawer(from); }
      else await act(async () => { button(from).click(); await settled(); });
      assert.match(text(), /Signed in to Team/);
      assert.deepEqual([expired(), accountsNow()!.current!.id], [[false], alex]);
    }
  });

  it("asks for the setting first where http is switched off, not for a sign-in that cannot work", async () => {
    setAllowsHttp(true);
    const depot = await add(plain, "alex");
    await act(settled);
    ended.add(`${plain.baseUrl} alex`);
    await fetchFor(depot)(`${plain.baseUrl}/api/v1/feed`).catch(() => {});
    setAllowsHttp(false);
    await draw();
    assert.match(text(), /isn’t encrypted/);
    assert.doesNotMatch(text(), /Sign in again/);
    await act(async () => setAllowsHttp(true));
    assert.match(text(), /Sign in to Depot again/);
  });

  it("asks for a newer app in place of the first screen if one has written the list", async () => {
    const name = "documents/servers.json", before = phone.files.get(name)!;
    phone.files.set(name, JSON.stringify({ version: 2, connections: [] }));
    try { await loadAccounts(); } finally { phone.files.set(name, before); }
    await draw("/");
    assert.match(text(), /Update Reslope.*Nothing is lost/);
    assert.deepEqual(phone.went, []);
  });

  it("offers to read the list again in place of the first screen", async () => {
    await add(team, "alex");
    const { list } = connections;
    connections.list = async () => { throw new Error("The phone is locked"); };
    try { await loadAccounts(); } finally { connections.list = list; }
    await draw("/welcome");
    assert.deepEqual(phone.went, ["redirect /"]);
    await draw("/");
    await act(async () => { button("Try again").click(); await settled(); });
    const menu = document.querySelector('[aria-label^="Open sidebar"]')!;
    assert.equal(menu.getAttribute("aria-label"), "Open sidebar. Team, alex@example.test");
    assert.equal(menu.textContent, "");
    assert.equal(accountsNow()!.unreadable, undefined);
  });
});
