import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";

/** The app as it starts: the module anew, with the files and secrets that are on the phone. */
let starts = 0;
const start = async (): Promise<typeof import("../src/secrets.ts")> => import(`../src/secrets.ts?start=${++starts}`);
const names = () => [...phone.secrets.keys()].sort();

beforeEach(() => { phone.files.clear(); phone.secrets.clear(); });
afterEach(() => { phone.locked = phone.full = false; });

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

it("gives out nothing until the earlier secrets are gone", async () => {
  await (await start()).secrets("tokens").write("a", 1);
  phone.files.clear();
  phone.locked = true;
  const { secrets } = await start();
  await assert.rejects(secrets("tokens").read("a"));
  phone.locked = false;
  assert.equal(await secrets("tokens").read("a"), null);
  assert.deepEqual(names(), []);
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
