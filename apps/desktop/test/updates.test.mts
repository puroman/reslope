import assert from "node:assert/strict";
import { it } from "node:test";
import { createUpdates } from "../src/updates.ts";

const pause = () => new Promise(done => setTimeout(done, 2));

/** Version 1.9.3 of the app, and answers that the test gives. */
function setup({ on = true, loads = true, keep = async (_on: boolean) => {} } = {}) {
  const asked: { answer(value: unknown): Promise<unknown>; fail(): Promise<unknown> }[] = [], loading: typeof asked = [], seen: string[] = [];
  const promised = (list: typeof asked) => new Promise<any>((resolve, reject) => list.push({ answer: value => { resolve(value); return pause(); }, fail: () => { reject(new Error("gone")); return pause(); } }));
  const updates = createUpdates({ version: "1.9.3", on, keep, ask: () => promised(asked), load: loads ? () => promised(loading) : undefined, changed: () => { seen.push(updates.state().is); }, now: () => 7 });
  return { updates, asked, loading, seen };
}
const list = (currentRelease: unknown) => ({ currentRelease, releases: [] });

it("asks nobody until the person wants it", async () => {
  const { updates, asked } = setup({ on: false });
  updates.start();
  assert.equal(asked.length, 0);
  assert.deepEqual(updates.state(), { on: false, version: "1.9.3", is: "unknown" });
  // Once, by the button. That turns nothing on.
  void updates.look();
  await asked[0].answer(list("1.9.3"));
  assert.deepEqual(updates.state(), { on: false, version: "1.9.3", is: "newest", at: 7 });
  await updates.turn(true);
  assert.equal(asked.length, 2);
  await updates.turn(false);
  await asked[1].answer(list("1.10.0"));
  assert.equal(updates.state().on, false);
});

it("downloads a newer version once, and then waits for a restart", async () => {
  const { updates, asked, loading, seen } = setup();
  updates.start();
  void updates.look();
  assert.equal(asked.length, 1);
  await asked[0].answer(list("1.10.0"));
  void updates.look();
  assert.deepEqual([asked.length, loading.length], [1, 1]);
  await loading[0].answer(undefined);
  assert.deepEqual(updates.state(), { on: true, version: "1.9.3", is: "ready", next: "1.10.0" });
  void updates.look();
  assert.equal(asked.length, 1);
  assert.deepEqual(seen, ["looking", "loading", "ready"]);
  // It is on the disk by now, whatever the person says about the next ones.
  for (const on of [false, true]) {
    await updates.turn(on);
    assert.deepEqual(updates.state(), { on, version: "1.9.3", is: "ready", next: "1.10.0" });
  }
  assert.equal(asked.length, 1);
});

it("says when a download fails, and tries it again", async () => {
  const { updates, asked, loading } = setup();
  updates.start();
  await asked[0].answer(list("2.0.0"));
  await loading[0].fail();
  assert.deepEqual(updates.state(), { on: true, version: "1.9.3", is: "failed", next: "2.0.0" });
  void updates.look();
  await asked[1].answer(list("2.0.0"));
  assert.equal(loading.length, 2);
});

it("looks once a day while the person wants it, and does not download a version again that has failed", async t => {
  const timers: [work: () => void, every: number][] = [];
  t.mock.method(globalThis, "setInterval", (work: () => void, every: number) => { timers.push([work, every]); return { unref() {} }; });
  const { updates, asked, loading } = setup();
  updates.start();
  await asked[0].answer(list("1.9.3"));
  assert.deepEqual(timers.map(([, every]) => every), [86_400_000]);
  const [[tomorrow]] = timers;
  tomorrow();
  assert.equal(asked.length, 2);
  await asked[1].answer(list("2.0.0"));
  await loading[0].fail();
  tomorrow();
  await asked[2].answer(list("2.0.0"));
  assert.deepEqual([loading.length, updates.state()], [1, { on: true, version: "1.9.3", is: "failed", next: "2.0.0" }]);
  tomorrow();
  await asked[3].answer(list("2.0.1"));
  assert.equal(loading.length, 2);
  await loading[1].fail();
  await updates.turn(false);
  tomorrow();
  assert.equal(asked.length, 4);
});

it("shows the choice only when it is saved, and keeps it for this run when it cannot be", async () => {
  const saving: { on: boolean; done(): void; fail(error: Error): void }[] = [];
  const { updates, asked } = setup({ on: false, keep: on => new Promise((done, fail) => saving.push({ on, done, fail })) });
  const on = updates.turn(true), off = updates.turn(false);
  await pause();
  assert.deepEqual([updates.state().on, asked.length, saving.map(({ on }) => on)], [false, 0, [true]]);
  saving[0].done();
  await on;
  assert.deepEqual([updates.state().on, asked.length], [true, 1]);
  await pause();
  // One after the other, so that the last choice is the one in the file.
  assert.deepEqual(saving.map(({ on }) => on), [true, false]);
  saving[1].fail(new Error("no space left"));
  await off;
  assert.equal(updates.state().on, false);
});

it("only names the newer version where the app cannot install it", async () => {
  const { updates, asked } = setup({ loads: false });
  updates.start();
  await asked[0].answer(list("1.9.10"));
  assert.deepEqual(updates.state(), { on: true, version: "1.9.3", is: "found", next: "1.9.10" });
});

it("takes no older version, and nothing that is not a list of versions", async () => {
  for (const older of ["1.9.3", "1.9.2", "1.8.9", "0.10.10"]) {
    const { updates, asked, loading } = setup();
    updates.start();
    await asked[0].answer(list(older));
    assert.deepEqual([updates.state().is, loading.length], ["newest", 0], older);
  }
  for (const odd of [null, "2.0.0", {}, list(2), list("2.0"), list("2.0.0-beta.1"), list("2.0.0\n"), list("../2.0.0")]) {
    const { updates, asked, loading } = setup();
    updates.start();
    await asked[0].answer(odd);
    assert.deepEqual([updates.state().is, loading.length], ["silent", 0], JSON.stringify(odd));
  }
});
