import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { Platform } from "react-native";

/** The app as it starts: the module anew, with the files and secrets that are on the phone. */
let starts = 0;
const start = async (): Promise<typeof import("../src/secrets.ts")> => import(`../src/secrets.ts?start=${++starts}`);
const names = () => [...phone.secrets.keys()].sort();

const system = Platform.OS, place = "documents/installed.json";
/** The app has run before, and somebody is signed in. */
const signedIn = async () => { await (await start()).secrets("tokens").write("a", 1); };
/** The secret can be read at a start with these files. */
const stays = async () => assert.equal(await (await start()).secrets("tokens").read("a"), 1);

beforeEach(() => { Platform.OS = "ios"; phone.files.clear(); phone.secrets.clear(); });
afterEach(() => { Platform.OS = system; phone.locked = phone.full = phone.unreadable = false; phone.unseen = undefined; });

it("keeps one entry per connection and kind, for this phone only", async () => {
  const { secrets } = await start();
  const tokens = secrets<{ token: string }>("tokens"), sessions = secrets<string>("session");
  assert.equal(await tokens.read("a"), null);
  await Promise.all([tokens.write("a", { token: "1" }), sessions.write("a", "2"), tokens.write("b", { token: "3" })]);
  await tokens.write("a", { token: "4" });
  assert.deepEqual([await tokens.read("a"), await sessions.read("a"), await tokens.read("b")], [{ token: "4" }, "2", { token: "3" }]);
  assert.deepEqual(names(), ["names", "session.a", "tokens.a", "tokens.b"]);
  for (const { keychainAccessible } of phone.secrets.values()) assert.equal(keychainAccessible, "after first unlock, this device only");
  await tokens.remove("a");
  await tokens.remove("never");
  assert.deepEqual([await tokens.read("a"), await sessions.read("a")], [null, "2"]);
  assert.deepEqual(names(), ["names", "session.a", "tokens.b"]);
});

it("keeps them when the app starts again", async () => {
  await (await start()).secrets("tokens").write("a", 1);
  assert.equal(await (await start()).secrets("tokens").read("a"), 1);
});

it("starts a new installation without the secrets of an earlier one, even if nobody signs in", async () => {
  const earlier = (await start()).secrets("tokens");
  await earlier.write("a", 1);
  await (await start()).secrets("session").write("a", 2);
  // The app is deleted. An iPhone removes its files only.
  phone.files.clear();
  await start();
  await new Promise(done => setTimeout(done));
  assert.deepEqual(names(), []);
});

it("deletes nothing while the app may not use its files, and goes on when it may", async () => {
  await signedIn();
  phone.unreadable = true;
  const tokens = (await start()).secrets("tokens");
  await assert.rejects(tokens.read("a"));
  assert.deepEqual(names(), ["names", "tokens.a"]);
  phone.unreadable = false;
  assert.equal(await tokens.read("a"), 1);
});

it("deletes nothing while its file is there but seems to be missing, and goes on when it is seen", async () => {
  await signedIn();
  // What a refused try leaves behind changes nothing for the next, also if the app sees that and only not the file itself.
  for (const unseen of [/./, /installed\.json$/, /installed\.json$/]) {
    phone.unseen = unseen;
    const tokens = (await start()).secrets("tokens");
    await assert.rejects(tokens.read("a"));
    await assert.rejects(tokens.read("a"));
  }
  assert.deepEqual([names(), phone.files.get(place)], [["names", "tokens.a"], "{}"]);
  phone.unseen = undefined;
  await stays();
});

/** A new installation whose files fail when the earlier secrets are gone. Some seem to be missing when somebody signs in, or at the start after that. */
for (const [fault, atSignIn, later] of [["ends", undefined, /./], ["full", /installed\.json$/, undefined]] as const)
  it(`keeps a sign-in in a new installation whose files failed at first: ${fault}`, async () => {
    await signedIn();
    phone.files.clear();
    const { delete: remove } = phone.secrets;
    phone.secrets.delete = function (name) { if (name === "names") phone[fault] = true; return remove.call(this, name); };
    try { await (await start()).secrets("tokens").read("a").catch(() => {}); } finally { phone.secrets.delete = remove; }
    assert.deepEqual([names(), phone[fault]], [[], true]);
    phone[fault] = false;
    phone.unseen = atSignIn;
    // Refused where the file is not seen, and then there is nothing to lose.
    const signsIn = await signedIn().then(() => true, () => false);
    phone.unseen = later;
    await (await start()).secrets("tokens").read("a").catch(() => {});
    phone.unseen = undefined;
    if (!signsIn) await signedIn();
    await stays();
  });

it("lets somebody sign in after a deletion that broke off, and removes the rest then", async () => {
  await signedIn();
  await (await start()).secrets("session").write("a", 2);
  phone.files.clear();
  const { delete: remove } = phone.secrets;
  phone.secrets.delete = function (name) { if (name === "session.a") throw new Error("The app was ended"); return remove.call(this, name); };
  // The first import of the app's own modules in this file, and so their start.
  const { connections, dropUnnamedSecrets } = await import("../src/connections.ts");
  try { await new Promise(done => setTimeout(done)); } finally { phone.secrets.delete = remove; }
  assert.deepEqual([names(), phone.files.get(place)], [["names", "session.a"], "{}"]);
  const { id } = await connections.add({ baseUrl: "https://team.example.test", label: "Team" }, { accessToken: "new" });
  await dropUnnamedSecrets();
  assert.deepEqual([names(), phone.secrets.get("names")!.value], [["names", `tokens.${id}`], JSON.stringify([`tokens.${id}`])]);
});

it("keeps everybody signed in whose app has been started before, also without space", async () => {
  phone.full = true;
  // Earlier versions could leave only the file beside, also with its first character alone.
  for (const [name, text] of [[place, "{}"], [`${place}.new`, "{}"], [`${place}.new`, "{"]] as const) {
    phone.files.clear();
    phone.files.set(name, text);
    phone.secrets.set("names", { value: '["tokens.a"]' });
    phone.secrets.set("tokens.a", { value: "1" });
    await stays();
  }
});

it("deletes nothing at a start on Android, whatever the files say", async () => {
  Platform.OS = "android";
  await signedIn();
  for (const text of [undefined, "", "{}"]) {
    if (text === undefined) phone.files.clear(); else phone.files.set(place, text);
    await stays();
  }
  phone.unreadable = true;
  await stays();
});

it("finds a secret again whose writing was cut short", async () => {
  const { secrets } = await start();
  await secrets("tokens").read("a");
  const real = phone.secrets.set;
  phone.secrets.set = function (name, value) { real.call(this, name, value); if (name === "tokens.a") throw new Error("The app was ended"); return this; };
  await assert.rejects(secrets("tokens").write("a", 1)).finally(() => { phone.secrets.set = real; });
  phone.files.clear();
  await (await start()).secrets("tokens").read("b");
  assert.deepEqual(names(), []);
});
