/** Connects agents to a library in the built app, with the real parts from pack.mjs. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { after, afterEach, before, it } from "node:test";
import { build } from "../build.mjs";
import type { LibraryFacts } from "../src/app/calls";
import { makeProject, startAgent, wordsOf } from "./agent.mts";
import { openApp, type App } from "./open-app.mts";

/** A short path for the sockets, and with spaces, as on a Mac. */
const temporary = realpathSync(mkdtempSync("/tmp/reslope-")), profile = join(temporary, "My data"), parts = join(temporary, "It's parts"), library = join(profile, "library");
const running = join(library, "running.json"), kept = (agent: string) => join(library, "agents", agent + ".json"), read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const log = () => existsSync(join(profile, "this-computer.log")) ? readFileSync(join(profile, "this-computer.log"), "utf8") : "";
const closed = /Reslope is not open\. Open it and try again\./, ended = /no longer connected to Reslope/;
before(async () => {
  await build();
  mkdirSync(profile);
  symlinkSync(join(import.meta.dirname, "dist/local"), parts);
});
after(() => rmSync(temporary, { recursive: true, force: true }));

async function until(ready: () => unknown, what: string) {
  for (const end = Date.now() + 30_000; !await ready(); await Bun.sleep(50)) assert.ok(Date.now() < end, `${what}\n${log()}`);
}
const apps: App[] = [];
afterEach(() => { for (const app of apps.splice(0)) app.kill("SIGKILL"); });
/** The app starts the library by itself only if it was on the screen when the window was closed. */
async function open() {
  const app = openApp(profile, parts);
  apps.push(app);
  await until(() => app.ask("run", 0, `reslope.state().then(({ here }) => { if (here.is === "off") reslope.open("this-computer"); return true; })`).catch(() => false), "The app has no window");
  await runs(app);
  return app;
}
const runs = (app: App) => until(() => app.ask("run", 0, `reslope.state().then(({ here }) => here.is === "running")`).catch(() => false), "The library does not run");
const does = <T,>(app: App, call: string) => app.ask<T>("run", 0, "reslope." + call);
const connected = async (app: App) => (await does<LibraryFacts>(app, "library()")).agents!;
const says = (app: App, words: string) => until(async () => (await app.ask<string>("run", 0, "document.body.innerText")).includes(words), "It does not say " + words);
const press = (app: App, label: string) => until(() => app.ask("run", 0, `[...document.querySelectorAll("button")].some(button => (button.ariaLabel ?? button.innerText) === ${JSON.stringify(label)} && (button.click(), true))`), "There is no button " + label);
const listens = (port: number) => {
  const heard: string[] = [], server = createServer(socket => socket.on("data", text => { heard.push(String(text)); socket.destroy(); }).on("error", () => {})).listen(port, "127.0.0.1");
  return once(server, "listening").then(() => ({ heard, server }));
};

it("leads from the empty library to the agents in Settings and back, each time", async () => {
  const app = await open(), front = async () => (await app.ask<number[]>("order")).at(-1), chosen = () => app.ask("run", 0, "document.activeElement.innerText");
  await until(async () => await front() === 1, "The library is not there");
  const middle = `[...document.querySelectorAll("#main a")].find(link => link.textContent === "Connect an agent")`, side = `[...document.querySelectorAll("aside a")].find(link => link.textContent === "Connect an agent")`;
  await until(() => app.ask("run", 1, `!!${middle} && !!${side}`).catch(() => false), "The library is not empty, or has no way to the agents");
  const address = await app.ask("address", 1);
  await app.ask("run", 1, "void (window.same = true)");
  for (const link of [middle, side, middle]) {
    await app.ask("run", 1, link + ".click()");
    await until(async () => await front() === 0 && await chosen() === "Claude Code", "The keyboard is not at the agents");
    if (link === side) await press(app, "Connect Claude Code").then(() => says(app, "Connected"));
    await app.ask("run", 0, `document.querySelector(".back").click()`);
    await until(async () => await front() === 1, "The library is not back");
    assert.ok(await app.ask("run", 1, `window.same && !!${middle}`), "The page has loaded again");
    assert.equal(await app.ask("address", 1), address);
  }
  assert.deepEqual(app.opened, []);
  // The next test begins without an agent.
  await app.ask("show", "agents");
  await press(app, "Disconnect Claude Code");
  await until(() => !existsSync(kept("claude")), "Claude Code is still connected");
});

it("lets each connected agent into the library until the person disconnects it, also after a restart at another address", async () => {
  const app = await open(), agents: Awaited<ReturnType<typeof startAgent>>[] = [], proxy = await listens(0);
  try {
    assert.deepEqual(await connected(app), []);
    // In Settings, as a person does it.
    await app.ask("show", "servers");
    await says(app, "It can read, change and delete everything in it.");
    await press(app, "Connect Claude Code");
    await says(app, "never used");
    const copied = once(app, "message") as Promise<[{ copied?: string }]>;
    app.send([0, "run", 0, `document.querySelector("#copy").click()`]);
    assert.equal((await copied)[0].copied, (await connected(app))[0].text);
    for (const agent of ["codex", "cursor"]) await does(app, `connectAgent("${agent}")`);
    // The person comes back to the window.
    await app.ask("run", 0, `dispatchEvent(new Event("focus"))`);
    const list = await connected(app), tokens = ["claude", "codex", "cursor"].map(agent => read(kept(agent)).token as string);
    assert.deepEqual(list.map(({ agent, used }) => [agent, used]), [["claude", undefined], ["codex", undefined], ["cursor", undefined]]);
    assert.ok(list.every(({ since }) => Math.abs(Date.now() - since!) < 60_000));
    assert.equal(new Set(tokens).size, 3);
    for (const token of tokens) assert.match(token, /^ahp_/);
    assert.deepEqual([kept(""), kept("claude"), kept("codex"), running].map((path, index) => (statSync(index ? path : join(library, "agents")).mode & 0o777).toString(8)), ["700", "600", "600", "600"]);

    // As a person copies them, with spaces and an apostrophe in the paths.
    const name = process.platform === "darwin" ? "reslope-this-mac" : "reslope-this-computer", claude = wordsOf(list[0].text, temporary), codex = wordsOf(list[1].text, temporary);
    assert.deepEqual([claude.before, codex.before], [["mcp", "add", "--scope", "user", name], ["mcp", "add", name]]);
    const { command, args } = JSON.parse(list[2].text).mcpServers[name];
    // Without the setting, Bun sends a report to its makers when it crashes. An agent keeps the command, so the app cannot correct it later.
    const own = ["/usr/bin/env", "DO_NOT_TRACK=1", join(parts, "bin/bun")];
    assert.deepEqual([claude.start.slice(0, 3), claude.start.at(-1), [command, ...args].slice(0, 3), args.at(-1)], [own, kept("claude"), own, kept("cursor")]);

    // The folder that an agent works in is somebody else's, and Bun would run what it says there.
    const one = makeProject(join(temporary, "one"), "tsconfig.json"), two = makeProject(join(temporary, "two"), "jsconfig.json");
    const through = `http://127.0.0.1:${(proxy.server.address() as { port: number }).port}`;
    for (const [start, cwd, env] of [[claude.start, one.folder, { HTTP_PROXY: through, http_proxy: through, ALL_PROXY: through }], [codex.start, two.folder, {}], [[command, ...args], one.below, {}]] as const)
      agents.push(await startAgent([...start], { cwd, env }));
    const [first, second, third] = agents;
    const bridge = first.child.pid, given = process.platform === "linux" ? readFileSync(`/proc/${bridge}/environ`, "utf8") : execFileSync("ps", ["-Eww", "-o", "command=", "-p", String(bridge)], { encoding: "utf8" }).split(kept("claude"))[1];
    assert.match(given, /DO_NOT_TRACK=1/);
    assert.ok(!one.ran() && !two.ran());
    const made = await first.call("reslope_publish", { title: "Tide table", html: "<h1>Low water at noon</h1>" });
    assert.equal(made.failed, false, made.text);
    const { slug } = JSON.parse(made.text);
    assert.match((await second.call("reslope_get_artifact", { slug })).text, /Tide table/);
    assert.equal((await third.call("reslope_delete", { slug })).failed, false);
    assert.equal((await second.call("reslope_get_artifact", { slug })).failed, true);
    assert.deepEqual(proxy.heard, []);
    assert.ok((await connected(app)).every(({ used }) => used! >= 0));

    // Its next start finds another port.
    const { address, pid } = read(running), place = join(library, "address.json"), other = { ...read(place), port: read(place).port + 1 };
    writeFileSync(place, JSON.stringify(other));
    await does(app, "restart()");
    // Nothing can end a token now, so the agent stays in the list.
    await assert.rejects(does(app, `disconnectAgent("codex")`));
    await press(app, "Disconnect Codex");
    await says(app, "Codex is still connected, because the library did not answer.");
    assert.ok(existsSync(kept("codex")));
    await until(() => existsSync(running) && read(running).pid !== pid, "It has not started again");
    await runs(app);
    assert.notEqual(read(running).address, address);
    for (const agent of agents) assert.equal((await agent.call("reslope_find", { query: "tide" })).failed, false);

    await press(app, "Disconnect Claude Code");
    await until(() => !existsSync(kept("claude")), "Claude Code is still connected");
    const refused = await first.call("reslope_find", { query: "tide" });
    assert.ok(refused.failed && ended.test(refused.text), refused.text);
    assert.equal((await second.call("reslope_find", { query: "tide" })).failed, false);
    assert.deepEqual((await connected(app)).map(({ agent }) => agent), ["codex", "cursor"]);
    // The library itself takes the token no more, whoever still has it.
    writeFileSync(kept("claude"), JSON.stringify({ id: "gone", token: tokens[0] }));
    const late = await first.call("reslope_find", { query: "tide" });
    assert.ok(late.failed && ended.test(late.text), late.text);
    assert.deepEqual((await connected(app)).map(({ agent }) => agent), ["codex", "cursor"]);
    assert.ok(!existsSync(kept("claude")));

    // The same command works again.
    await does(app, `connectAgent("claude")`);
    assert.equal((await first.call("reslope_find", { query: "tide" })).failed, false);

    tokens.push(read(kept("claude")).token);
    const seen = [execFileSync("ps", ["-axww", "-o", "command="], { encoding: "utf8", maxBuffer: 1 << 26 }), log(), JSON.stringify(list), ...agents.map(({ said }) => said())].join("\n");
    assert.ok(seen.includes("agent-bridge.mjs"));
    for (const token of tokens) assert.ok(!seen.includes(token));

    app.kill();
    await app.gone;
    assert.ok(!existsSync(running));
    for (const agent of agents) {
      const answer = await agent.call("reslope_find", { query: "tide" });
      assert.ok(answer.failed && closed.test(answer.text), answer.text);
      assert.equal(await agent.leave(), 0);
    }
  } finally {
    proxy.server.close();
    for (const { child } of agents) child.kill("SIGKILL");
  }
});

it("sends nothing after a crash of the app, although the address is still written down", async () => {
  const app = await open(), { start } = wordsOf((await connected(app)).find(({ agent }) => agent === "codex")!.text, temporary);
  app.kill("SIGKILL");
  await app.gone;
  const { address, pid } = read(running), gone = () => { try { process.kill(pid, 0); return false; } catch { return true; } };
  await until(gone, "The server is still there");
  const other = await listens(Number(new URL(address).port)), agent = await startAgent(start);
  try {
    // An agent that starts while the app is closed still learns what it could do.
    assert.ok((await agent.ask("tools/list")).result.tools.length > 20);
    const answer = await agent.call("reslope_find", { query: "tide" });
    assert.ok(answer.failed && closed.test(answer.text), answer.text);
    assert.deepEqual(other.heard, []);
    // The next start of the library is enough.
    other.server.close();
    await open();
    assert.equal((await agent.call("reslope_find", { query: "tide" })).failed, false);
  } finally {
    other.server.close();
    agent.child.kill("SIGKILL");
  }
});

it("starts the library, and says what Settings needs, also when the files for agents are damaged", async () => {
  rmSync(running, { recursive: true, force: true });
  mkdirSync(join(running, "folder"), { recursive: true });
  mkdirSync(join(library, "agents"), { recursive: true });
  writeFileSync(kept("claude"), "{");
  const app = await open();
  assert.match(log(), /app  +Agents may look for the library at an old address: .*running\.json/);
  assert.ok((await connected(app)).every(({ agent }) => agent !== "claude"));
  rmSync(join(library, "agents"), { recursive: true });
  writeFileSync(join(library, "agents"), "not a folder");
  assert.equal((await does<LibraryFacts>(app, "library()")).folder, library);
  rmSync(join(library, "agents"));
  rmSync(running, { recursive: true });
});
