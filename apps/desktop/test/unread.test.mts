import assert from "node:assert/strict";
import { it } from "node:test";
import { createUnread, type Answer } from "../src/unread.ts";

const pause = () => new Promise(done => setTimeout(done, 2));

/** Servers that answer when the test says so. The clock stands still unless the test moves it. */
function setup(list: [id: string, server: string][]) {
  const asks: { id: string; answer(value: Answer): Promise<unknown>; fail(): Promise<unknown> }[] = [], accounts = list.map(([id, baseUrl]) => ({ id, baseUrl }));
  let at = 0, changes = 0;
  const unread = createUnread({
    accounts: async () => [...accounts],
    ask: id => new Promise((resolve, reject) => {
      const over = (act: () => void) => { asks.splice(asks.findIndex(ask => ask.id === id), 1); act(); return pause(); };
      asks.push({ id, answer: value => over(() => resolve(value)), fail: () => over(() => reject(new Error("gone"))) });
    }),
    changed: () => { changes++; }, now: () => at,
  });
  return { unread, asks, accounts, waiting: () => asks.map(({ id }) => id), later: (seconds: number) => { at += seconds * 1000; }, changes: () => changes,
    look: async (fresh?: boolean) => { void unread.look(fresh); await pause(); } };
}
const some = (count: number, more = false) => ({ count, more });

it("asks one question at a time for each server, and keeps the accounts apart", async () => {
  const { unread, asks, waiting, look, changes } = setup([["ann", "one"], ["ben", "one"], ["cat", "two"]]);
  await look();
  assert.deepEqual(waiting(), ["ann", "cat"]);
  await look(true);
  assert.deepEqual(waiting(), ["ann", "cat"]);
  await asks[0].answer(some(3));
  assert.deepEqual(waiting(), ["cat", "ben"]);
  await asks[1].answer(some(30, true));
  await asks[0].answer(null);
  assert.deepEqual(["ann", "ben", "cat"].map(unread.of), [some(3), some(30, true), undefined]);
  assert.equal(changes(), 2);
});

it("asks once more when the person may have read something while an answer was on its way", async () => {
  const { unread, asks, waiting, look } = setup([["ann", "one"]]);
  await look();
  await look();
  await look(true);
  await look(true);
  await asks[0].answer(some(3));
  assert.deepEqual(waiting(), ["ann"]);
  await asks[0].answer(some(0));
  assert.deepEqual([unread.of("ann"), waiting()], [some(0), []]);
  // The window came to the front again a moment later.
  await look();
  assert.deepEqual(waiting(), []);
});

it("asks only the server again whose answer was on its way, and then stops", async () => {
  const unread = createUnread({ accounts: async () => ["one", "two", "three"].map(id => ({ id, baseUrl: id })), changed: () => {},
    ask: async id => { asked.push(id); await new Promise(done => setTimeout(done, 5)); return some(1); } }), asked: string[] = [];
  const first = unread.look(true);
  await pause();
  await Promise.all([first, unread.look(true)]);
  // Endless, if one server's second question makes the others ask again.
  await new Promise(done => setTimeout(done, 100));
  assert.deepEqual(asked.sort(), ["one", "one", "three", "three", "two", "two"]);
});

it("asks the next account when only one of them fails", async () => {
  const { unread, asks, waiting, look, later } = setup([["ann", "one"], ["ben", "one"]]);
  for (let day = 0; day < 3; day++) {
    await look();
    await asks[0].answer(null);
    assert.deepEqual(waiting(), ["ben"]);
    await asks[0].answer(some(day + 1));
    assert.deepEqual([unread.of("ann"), unread.of("ben"), waiting()], [undefined, some(day + 1), []]);
    later(300);
  }
});

it("waits as long as a server asks, and longer each time it does not answer, unless the person looks", async () => {
  const { unread, asks, waiting, look, later } = setup([["ann", "one"], ["ben", "one"]]);
  await look();
  await asks[0].answer(some(2));
  await asks[0].answer({ retryAfter: 600 });
  later(599);
  await look(true);
  assert.deepEqual(waiting(), []);
  later(1);
  for (const seconds of [60, 120, 240, 480, 960, 1800, 1800]) {
    await look();
    assert.deepEqual(waiting(), ["ann"], String(seconds));
    await asks[0].fail();
    // Nobody else on this server is asked either.
    later(seconds - 1);
    await look();
    assert.deepEqual(waiting(), [], String(seconds));
    later(1);
  }
  assert.deepEqual(unread.of("ann"), some(2));
  await look();
  await asks[0].fail();
  // The person opens the menu, and again and again.
  later(9);
  await look(true);
  assert.deepEqual(waiting(), []);
  later(1);
  await look(true);
  await asks[0].answer(some(1));
  await asks[0].fail();
  later(60);
  await look();
  assert.deepEqual(waiting(), ["ann"], "An answer does not end the longer waits");
});

it("asks nothing while the computer sleeps, and forgets an account that is gone", async () => {
  const { unread, asks, accounts, waiting, look, later } = setup([["ann", "one"], ["ben", "one"]]);
  await look();
  unread.sleep(true);
  await asks[0].answer(some(2));
  later(3600);
  await look(true);
  assert.deepEqual(waiting(), []);
  accounts.shift();
  unread.sleep(false);
  await pause();
  assert.deepEqual([waiting(), unread.of("ann")], [["ben"], undefined]);
});
