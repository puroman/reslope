import assert from "node:assert/strict";
import { request } from "node:http";
import { networkInterfaces } from "node:os";
import { it } from "node:test";
import type { Connection } from "@reslope/connections";
import type { Attempt, Failure } from "@reslope/connections/sign-in";
import { listen } from "../src/listener.ts";
import { nameOf } from "../src/names.ts";
import { createSignInFlow, type Host, type Target } from "../src/sign-in/flow.ts";

const target: Target = { baseUrl: "https://team.example.test", allowInsecureHttp: false, name: "Team", address: "team.example.test" };
const connection = { id: "one", account: { subject: "1", email: "ada@example.test" } } as Connection;
type Finish = Awaited<ReturnType<Attempt["finish"]>>;
const session = { ok: true, value: { accountId: "1" } } as const;

/** The flow with the real listener and a sign-in that answers what the test says. */
function setup(result: Finish = { ok: true, value: { connection, added: true } }, more: Partial<Host> = {}) {
  const seen = { opened: [] as string[], starts: [] as Parameters<Host["signIn"]["start"]>[0][], cancelled: 0, finished: 0, shown: 0, ended: 0, undone: [] as unknown[][], steps: [] as (string | undefined)[] };
  const flow = createSignInFlow({
    nameOf,
    signIn: {
      async start(options) {
        seen.starts.push(options);
        return { address: "https://team.example.test/oauth/authorize?state=right", cancel() { seen.cancelled++; },
          finish: async returned => returned.startsWith(options.redirectUri + "?") && returned.includes("state=right") ? result : { ok: false, reason: "invalid-return" } };
      },
    },
    canKeep: () => true, unsaved: () => 0, ask: async () => ({ can: "ready" }), listen: arrive => listen("Welcome back", arrive), openBrowser: address => { seen.opened.push(address); },
    hold: (_target, work) => { void work.finally(() => { seen.ended++; }); }, changed: () => { seen.steps.push(flow.state()?.step); }, open: async () => {
      seen.finished++;
      return session;
    }, show: async () => { seen.shown++; }, hasEnded: async () => false, undo: async (...values) => { seen.undone.push(values); }, ...more,
  });
  const back = () => seen.starts.at(-1)!.redirectUri;
  return { flow, seen, back, arrive: (query = "?code=1&state=right") => call(back() + query) };
}

/** The status and the text, or null if nobody answers. */
function call(address: string, { method = "GET", host, at }: { method?: string; host?: string; at?: string } = {}): Promise<[number, string] | null> {
  const url = new URL(address);
  return new Promise(done => request({ host: at ?? url.hostname, port: url.port, path: url.pathname + url.search, method, agent: false, headers: { host: host ?? url.host } }, response => {
    let text = "";
    response.on("data", part => { text += part; }).on("end", () => done([response.statusCode!, text]));
  }).on("error", () => done(null)).end());
}
const settled = () => new Promise(done => setTimeout(done, 20));

it("listens on this computer only, for one address, and only for the return it waits for", async () => {
  const { flow, seen, back, arrive } = setup();
  await flow.begin(target);
  assert.match(back(), /^http:\/\/127\.0\.0\.1:\d+\/signed-in$/);
  const right = back() + "?code=1&state=right", { host, port } = new URL(back());
  for (const [address, options] of [
    [back()], [back() + "?code=1&state=wrong"], [right.replace("/signed-in", "/")], [right.replace("/signed-in", "/signed-in/")], [right.replace("/signed-in", "/SIGNED-IN")],
    [right, { method: "POST" }], [right, { method: "HEAD" }], [right, { method: "OPTIONS" }],
    [right, { host: "localhost:" + port }], [right, { host: "team.example.test" }],
  ] as [string, Parameters<typeof call>[1]?][]) assert.deepEqual(await call(address, options), [404, ""], address + JSON.stringify(options));
  const others = ["::1", ...Object.values(networkInterfaces()).flat().filter(entry => entry!.family === "IPv4" && !entry!.internal).map(entry => entry!.address)];
  for (const at of others) assert.equal(await call(right, { at, host }), null, at);
  assert.equal(flow.state()?.step, "waiting");
  assert.equal(seen.finished, 0);
  assert.equal(seen.starts[0].label, target.name);

  assert.deepEqual(await arrive(), [200, "Welcome back"]);
  await settled();
  assert.deepEqual(flow.state(), { step: "done", name: "Team", address: "team.example.test", expected: undefined, isNew: true, another: undefined, account: "ada@example.test", release: undefined });
  assert.deepEqual([seen.finished, seen.opened.length, seen.undone], [1, 1, []]);
  assert.equal(await arrive(), null, "It still listens after the sign-in");
});

it("shows the server mark during sign-in and hands its look to the opened account", async () => {
  const look = { color: "#123a56", theme: "warm", mark: "M2,4h20L12,22Z" } as const;
  let opened;
  const { flow, arrive } = setup(undefined, {
    ask: async () => ({ can: "ready", look }),
    show: async (_, found) => { opened = found; },
  });
  await flow.begin(target);
  assert.deepEqual(flow.state()?.look, look);
  assert.equal(opened, undefined);
  await arrive();
  await settled();
  assert.deepEqual(opened, look);
});

it("says how each sign-in ended, and stops listening", async () => {
  for (const [failure, step, more] of [
    [{ reason: "declined" }, "declined"], [{ reason: "expired" }, "expired"], [{ reason: "signed-out" }, "expired"], [{ reason: "offline" }, "offline"], [{ reason: "offline", status: 503 }, "offline", { status: 503 }],
    [{ reason: "busy", retryAfter: 60 }, "busy"], [{ reason: "storage" }, "storage"], [{ reason: "too-old", release: "0.3.0" }, "too-old", { release: "0.3.0" }],
    [{ reason: "wrong-account", account: { email: "ben@example.test" } }, "wrong-account", { account: "ben@example.test" }],
  ] as [Omit<Failure, "ok">, string, object?][]) {
    const { flow, seen, arrive } = setup({ ok: false, ...failure } as Failure);
    await flow.begin(target);
    assert.equal((await arrive())?.[0], 200);
    await settled();
    assert.deepEqual({ ...flow.state() }, { name: "Team", address: "team.example.test", expected: undefined, isNew: true, another: undefined, step, ...more });
    assert.equal(await arrive(), null, step);
    assert.deepEqual([seen.finished, seen.cancelled, flow.browser(), seen.undone], [0, 1, undefined, []]);
    // The next try starts from the beginning. After somebody else signed in, the browser asks who it is.
    await flow.retry();
    assert.deepEqual(seen.starts.map(start => start.chooseAccount), [false, step === "wrong-account"]);
    flow.stop();
  }
});

it("undoes a sign-in whose session does not open or that cannot be stored, and says why", async () => {
  const full = async () => { throw new Error("The disk is full"); };
  for (const [open, step, more] of [
    [async () => ({ ok: false, reason: "busy", retryAfter: 60 }), "busy"], [async () => ({ ok: false, reason: "offline" }), "offline"], [async () => ({ ok: false, reason: "offline", status: 503 }), "offline", { status: 503 }],
    [async () => ({ ok: false, reason: "signed-out" }), "expired"], [async () => ({ ok: false, reason: "too-old", release: "0.3.0" }), "too-old", { release: "0.3.0" }],
    [full, "storage"], [undefined, "storage"],
  ] as [Host["open"] | undefined, string, object?][]) {
    const { flow, seen, arrive } = setup(undefined, open ? { open } : { show: full });
    await flow.begin(target);
    assert.equal((await arrive())?.[0], 200);
    await settled();
    assert.deepEqual({ ...flow.state() }, { name: "Team", address: "team.example.test", expected: undefined, isNew: true, another: undefined, step, ...more });
    assert.deepEqual([seen.undone, seen.steps.includes("done")], [[["one", true]], false]);
  }
});

it("undoes a sign-in that was cancelled while its session opens", async () => {
  for (const added of [true, false]) {
    let answer = (_session: typeof session) => {};
    const { flow, seen, arrive } = setup({ ok: true, value: { connection, added } }, { open: () => new Promise(done => { answer = done; }) });
    await flow.begin(target);
    // Not for a return that another program made up.
    await arrive("?code=1&state=wrong");
    assert.deepEqual([flow.state()?.step, seen.steps.includes("finishing")], ["waiting", false]);
    await arrive();
    assert.deepEqual([flow.state()?.step, flow.browser()], ["finishing", undefined]);
    // Only the return with the wrong secret is done.
    assert.equal(seen.ended, 1, "Quitting would not wait for it");
    flow.stop();
    await settled();
    assert.deepEqual([seen.undone, seen.ended], [[["one", added]], 2]);
    answer(session);
    await settled();
    assert.deepEqual([flow.state(), seen.undone.length, seen.shown, seen.steps.includes("done")], [null, 1, 0, false]);
  }
});

it("goes on waiting for the browser after a return that is wrong although it has the right secret", async () => {
  const wrong = { ok: false, reason: "invalid-return" } as const, { flow, seen, arrive } = setup(wrong);
  await flow.begin(target);
  assert.equal((await arrive())?.[0], 404);
  assert.deepEqual([flow.state()?.step, seen.steps.includes("finishing"), flow.browser()], ["waiting", true, seen.opened[0]]);
  // A return that leads to itself, and one that leads nowhere.
  for (const query of ["?return_to=%23", "?return_to=http://["]) assert.deepEqual(await arrive(query), [404, ""], query);
  assert.equal(flow.state()?.step, "waiting");
  flow.stop();

  // The browser comes twice, and only the first return counts.
  const other: Finish = { ok: false, reason: "wrong-account", account: { subject: "2", email: "ben@example.test" } };
  for (const [first, second, step] of [
    [{ ok: true, value: { connection, added: true } }, wrong, "done"], [other, wrong, "wrong-account"], [other, { ok: false, reason: "expired" }, "wrong-account"],
  ] as [Finish, Finish, string][]) {
    const results = [first, second];
    let last: Promise<unknown> = Promise.resolve();
    const twice = setup(undefined, { signIn: { start: async options => {
      twice.seen.starts.push(options);
      return { address: "https://team.example.test/oauth/authorize?state=right", cancel() {}, finish() {
        const result = last.then(settled).then(() => results.shift()!);
        last = result;
        return result;
      } };
    } } });
    await twice.flow.begin(target);
    assert.deepEqual((await Promise.all([twice.arrive(), twice.arrive()])).map(answer => answer?.[0]).sort(), [200, 404]);
    await settled();
    assert.deepEqual([twice.flow.state()?.step, twice.seen.steps.slice(twice.seen.steps.indexOf("finishing")).includes("waiting")], [step, false]);
  }
});

it("adds another account only if it is not there yet, and lets the person choose it in the browser", async () => {
  const another = { ...target, another: true }, there = { ok: false, reason: "already-signed-in", connection } as Finish;
  for (const [result, ended, more] of [
    [{ ok: true, value: { connection, added: true } }, false, { step: "done" }], [{ ok: false, reason: "declined" }, false, { step: "declined" }],
    [there, false, { step: "already-signed-in", account: "ada@example.test", there: { id: "one", ended: false } }],
    [there, true, { step: "already-signed-in", account: "ada@example.test", there: { id: "one", ended: true } }],
  ] as [Finish, boolean, object][]) {
    const { flow, seen, arrive } = setup(result, { hasEnded: async () => ended });
    await flow.begin(another);
    assert.equal(flow.state()?.another, true);
    await arrive();
    await settled();
    assert.partialDeepStrictEqual(flow.state(), more);
    assert.deepEqual([seen.finished, seen.undone], [result.ok ? 1 : 0, []]);
    // The same address works again, and still asks for the account.
    await flow.retry();
    assert.deepEqual(seen.starts.map(({ chooseAccount, onlyNew }) => [chooseAccount, onlyNew]), [[true, true], [true, true]]);
    flow.stop();
  }
  const { flow, seen } = setup();
  await flow.begin(target);
  assert.deepEqual(seen.starts.map(({ chooseAccount, onlyNew }) => [chooseAccount, !!onlyNew]), [[false, false]]);
  flow.stop();
});

it("does not open the browser when the sign-in could not work", async () => {
  for (const [more, step] of [
    [{ canKeep: () => false }, "storage"], [{ ask: async () => ({ can: "too-old" as const }) }, "too-old"], [{ ask: async () => ({ can: "off" as const }) }, "off"],
    [{ ask: async () => ({ can: "too-new" as const }) }, "too-new"],
    [{ ask: async () => { throw new Error("no answer"); } }, "offline"], [{ ask: async () => ({ can: "busy" as const }) }, "busy"],
  ] as [Partial<Host>, string][]) {
    const { flow, seen } = setup(undefined, more);
    await flow.begin(target);
    assert.equal(flow.state()?.step, step);
    assert.deepEqual([seen.opened, seen.starts], [[], []]);
  }
});

it("stops listening when the person cancels, starts again or waits for ten minutes", async () => {
  for (const another of [undefined, true]) {
    const aim = { ...target, another }, { flow, seen, back, arrive } = setup();
    await flow.begin(aim);
    flow.stop();
    assert.equal(await arrive(), null);
    assert.equal(flow.state(), null);

    await flow.begin(aim);
    const first = back();
    await flow.begin(aim);
    assert.equal(await call(first + "?code=1&state=right"), null);
    flow.stop();
    assert.deepEqual([seen.cancelled, seen.finished], [3, 0]);

    // Cancelled before the browser was opened.
    const opened = seen.opened.length, starting = flow.begin(aim);
    flow.stop();
    await starting;
    assert.equal(seen.opened.length, opened);

    const wait = globalThis.setTimeout;
    let end = () => {};
    globalThis.setTimeout = ((work: () => void, ms: number) => {
      if (ms !== 600_000) return wait(work, ms);
      end = work;
      return wait(() => {}, 0);
    }) as typeof setTimeout;
    try { await flow.begin(aim); } finally { globalThis.setTimeout = wait; }
    end();
    assert.equal(flow.state()?.step, "timed-out");
    assert.equal(await arrive(), null);
  }
});
