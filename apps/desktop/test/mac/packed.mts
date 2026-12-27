/**
 * Send, Get and Take theirs in the packed app, 30 quits (#567), and another libvips in it. For run.sh.
 * The app starts through test/app.mjs, so it uses no keychain and shows nothing. Everything is in throwaway folders.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { build } from "../../build.mjs";
import { inside } from "../../package/mac.mjs";
import { openApp, openProgram } from "../../parts/open-app.mts";
import { pretend } from "../local-programs.mts";
import { startReslope } from "../reslope.mts";

/** A libvips that is not ours: a later build by the same people. */
const other = { url: "https://registry.npmjs.org/@img/sharp-libvips-darwin-arm64/-/sharp-libvips-darwin-arm64-1.3.5.tgz", sha256: "621dcd7e48eabaa250f822f6cba9aabc77fc1349c448e1c2e46837c9049f4e70", vips: "8.18.8" };
// "pretend" tries this script itself, also on Linux: the app from the source, with a second server behind a library that only pretends.
const trial = process.argv[2] === "pretend", name = process.platform === "darwin" ? "This Mac" : "This computer";
const folder = trial ? "/nowhere" : process.argv[2], { program } = inside(folder), profile = realpathSync(mkdtempSync("/tmp/reslope-"));
const updatesOff = (path: string) => writeFileSync(join(path, "updates.json"), `{ "on": false }`);
updatesOff(profile);
const reports = () => (trial ? [] : readdirSync(join(homedir(), "Library/Logs/DiagnosticReports"))).filter(name => /^(Reslope|Electron|bun|postgres|keeper)/i.test(name)), had = new Set(reports());
let app: any, opened: string[] = [], failed = 0;
const text = () => app.ask("run", 0, "document.body.innerText").catch(() => "");
async function until(ready: () => unknown, what: string, ms = 20_000) { for (const end = Date.now() + ms; !await Promise.race([Promise.resolve(ready()).catch(() => false), pause(2000).then(() => false)]); await pause(50)) if (Date.now() > end) throw Error(`${what}. The app shows: ${await Promise.race([text(), pause(2000)])}`); }
const says = (words: string) => until(async () => (await text()).replace(/\s+/g, " ").includes(words), `It does not say “${words}”`);
async function press(label: string) {
  const find = `[...document.querySelectorAll("button:not(:disabled)")].findLast(button => (button.ariaLabel ?? button.innerText).trim() === ${JSON.stringify(label)})`;
  await until(() => app.ask("run", 0, `!!(${find})`), `There is no button “${label}”`);
  await app.ask("run", 0, `void ${find}.click()`);
}
async function start(at = program, data = profile) {
  opened = [];
  app = trial ? openApp(data, join(data, "parts")) : openProgram(at, data);
  app.on("message", (message: { opened?: string }) => { if (message.opened) opened.push(message.opened); });
  await until(() => app.ask("ready"), "The app does not start");
}
const front = async () => (await app.ask("order")).at(-1) as number;
async function quit() {
  app.kill();
  const late = setTimeout(() => app.kill("SIGKILL"), 40_000), gone = await app.gone; clearTimeout(late);
  assert.deepEqual([gone, app.faults], [[0, null], []]);
}
async function step(name: string, run: () => Promise<unknown>) {
  const from = Date.now();
  try { const more = await run(); console.log("ok  ", name, more ?? "", `${((Date.now() - from) / 1000).toFixed(0)} s`); }
  catch (error) { failed++; console.log("FAIL", name, String((error as Error).stack ?? error).slice(0, 1500)); app?.kill("SIGKILL"); await app?.gone; }
}
/** Opens the library of this Mac. The first time, a person chooses it. */
async function openLibrary() {
  if (await app.ask("run", 0, `document.querySelectorAll(".pick").length > 1`)) await app.ask("run", 0, `document.querySelectorAll(".pick")[1].click()`);
  else await app.ask("menu", "Servers", name);
  let view = 0;
  await until(async () => (view = await front()) && !(await app.ask("address", view)).startsWith(acme.address) && await app.ask("run", view, `!!document.querySelector("#feed-results, .fs-viewer, main")`), "The library is not there", 40_000);
  return view;
}
if (trial) {
  await build();
  const own = await startReslope(), owner = own.browser("owner"); await owner.signIn();
  const cookie = "reslope_session=" + owner.session(), { user } = await (await fetch(own.address + "/api/v1/auth/me", { headers: { cookie } })).json();
  pretend(join(profile, "parts"));
  writeFileSync(join(profile, "parts/upstream"), JSON.stringify({ address: own.address, cookie, id: user.id }));
}
const acme = await startReslope(), person = acme.browser("owner");
try {
  await person.signIn();
  const cookie = "reslope_session=" + person.session(), there = (path: string, init: RequestInit = {}) => fetch(acme.address + path, { ...init, headers: { "content-type": "application/json", cookie, origin: acme.address } });
  let view = 0;
  /** The library's own page asks, as the person's browser would. */
  const mine = (path: string, body?: object) => app.ask("run", view, `fetch(${JSON.stringify(path)}, ${body ? `{ method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify(body))} }` : "{}"}).then(async answer => { if (!answer.ok) throw Error(answer.status + await answer.text()); return answer.json(); })`);
  const page = (expectedVersion?: string) => ({ mode: "paste", title: "Autumn plan", html: `<title>Autumn plan</title><p>${crypto.randomUUID()}</p>`, ...expectedVersion && { expectedVersion } });
  const versionsThere = async (slug: string) => (await (await there(`/api/v1/artifacts/${slug}/versions`)).json()).versions as { id: string }[];
  const versionsHere = async (slug: string) => (await mine(`/api/v1/artifacts/${slug}/versions`)).versions as { id: string }[];
  const publishThere = async (slug: string) => assert.ok((await there(`/api/v1/artifacts/${slug}/versions`, { method: "POST", body: JSON.stringify(page((await versionsThere(slug))[0].id)) })).ok);
  const move = (slug: string) => app.ask("run", view, `void location.assign("/api/desktop/move?artifact=${slug}")`);
  let plan: { slug: string }, slug = "";
  await step("send, get, take theirs", async () => {
    await start();
    view = await openLibrary();
    plan = await mine("/api/v1/artifacts", page());
    await app.ask("menu", "File", "Add server…");
    await until(() => app.ask("run", 0, `!!document.querySelector("#address")`), "There is no field for the address");
    await app.ask("run", 0, `void (document.querySelector("#address").value = ${JSON.stringify(acme.address)})`);
    await press("Continue");
    await until(() => opened.length, "The browser does not open");
    assert.equal((await fetch(await person.approve(opened.at(-1)!))).status, 200);
    await says("Signed in to Reslope"); await press("Open Reslope");
    await until(front, "The server is not there");
    view = await openLibrary();
    await move(plan.slug); await press("Send to Reslope"); await says("Both have the same newest version.");
    slug = JSON.parse(readFileSync(join(profile, "library/links.json"), "utf8")).find(({ link }: any) => link.here === plan.slug).link.there;
    assert.equal((await versionsThere(slug)).length, 1);
    await publishThere(slug); await press("Close"); await move(plan.slug);
    await press("Get newest version"); await says(`The newest version is on ${name}.`);
    assert.equal((await versionsHere(plan.slug)).length, 2);
    await press("Close");
    await mine(`/api/v1/artifacts/${plan.slug}/versions`, page((await versionsHere(plan.slug))[0].id)); await publishThere(slug);
    await move(plan.slug); await says(`It was changed on ${name} and on Reslope.`); await press("Take theirs");
    await says("Your version is saved as “Autumn plan (my version)”");
    await press("Close");
    await quit();
    await start(); view = await openLibrary();
    assert.ok((await versionsHere(plan.slug)).length >= 3);
    await quit();
  });
  await step("30 quits (#567)", async () => {
    let ended = 0; const faults: string[] = [];
    for (let n = 0; n < 30; n++) {
      // At once, in the middle of the start of the library, with the library in front, and with the server in front.
      await start();
      if (n % 4 === 1) await pause(Math.random() * 1500);
      if (n % 4 > 1) await openLibrary();
      if (n % 4 === 3) { await app.ask("menu", "Servers", (await app.ask("labels", "Servers")).find((label: string) => /Reslope/.test(label))); await pause(300); }
      try { await quit(); ended++; } catch (error) { faults.push(`${n}: ${String(error).slice(0, 200)}`); app.kill("SIGKILL"); await app.gone; }
    }
    const crashes = reports().filter(name => !had.has(name));
    assert.deepEqual([ended, faults, crashes], [30, [], []]);
    return "30 of 30 ended with 0, no crash report";
  });
  if (!trial) await step("another libvips", async () => {
    const work = realpathSync(mkdtempSync("/tmp/reslope-")), archive = Buffer.from(await (await fetch(other.url)).arrayBuffer());
    assert.equal(createHash("sha256").update(archive).digest("hex"), other.sha256);
    writeFileSync(join(work, "other.tgz"), archive);
    execFileSync("tar", ["xf", join(work, "other.tgz"), "-C", work]);
    const newer = join(work, `package/lib/libvips-cpp.${other.vips}.dylib`), copy = join(folder, "../../vips"); rmSync(copy, { recursive: true, force: true });
    execFileSync("cp", ["-Rc", folder, copy]);
    const its = inside(copy), local = join(its.resources, "local"), libs = join(local, "server/app/node_modules/@img/sharp-libvips-darwin-arm64/lib"), name = readdirSync(libs).find(file => file.endsWith(".dylib"))!, lib = join(libs, name), bundle = join(copy, "Reslope.app");
    const says = (command: string, ...values: string[]) => { const { status, stdout, stderr, signal } = spawnSync(command, values, { encoding: "utf8", timeout: 20_000 }); return `${status ?? signal} ${(stdout + stderr).trim().slice(0, 300)}`; };
    // Asked of the library itself, because sharp reads its version from a file beside it.
    const sharp = () => says(join(local, "bin/bun"), "-e", `const sharp = require(${JSON.stringify(join(local, "server/app/node_modules/sharp"))}); const out = await sharp({ create: { width: 9, height: 9, channels: 3, background: "red" } }).png().toBuffer(); console.log(String(require("bun:ffi").dlopen(${JSON.stringify(lib)}, { vips_version_string: { returns: "cstring" } }).symbols.vips_version_string()), out.length)`);
    const app30 = async () => { const data = realpathSync(mkdtempSync("/tmp/reslope-")); updatesOff(data); try { await start(its.program, data); await openLibrary(); await quit(); return "starts, opens its library and quits"; } catch (error) { app?.kill("SIGKILL"); return "does not: " + String(error).slice(0, 300); } finally { rmSync(data, { recursive: true, force: true }); } };
    const seen: Record<string, string> = { "as packed": sharp() };
    copyFileSync(newer, lib);
    seen["replaced, not signed again: libvips"] = sharp();
    assert.ok(seen["replaced, not signed again: libvips"].startsWith("0 " + other.vips), seen["replaced, not signed again: libvips"]);
    seen["replaced, not signed again: codesign"] = says("codesign", "--verify", "--deep", "--strict", bundle);
    seen["replaced, not signed again: app"] = await app30();
    seen["signs the library"] = says("codesign", "--force", "--sign", "-", lib);
    seen["signs the app"] = says("codesign", "--force", "--sign", "-", "--preserve-metadata=entitlements,flags,runtime", bundle);
    seen["signed again: codesign"] = says("codesign", "--verify", "--deep", "--strict", bundle);
    seen["signed again: libvips"] = sharp();
    seen["signed again: app"] = await app30();
    console.log(JSON.stringify(seen, null, 2));
    for (const path of [copy, work]) rmSync(path, { recursive: true, force: true });
  });
} finally {
  app?.kill("SIGKILL"); await app?.gone; await acme.stop();
  rmSync(profile, { recursive: true, force: true });
}
console.log("new crash reports:", reports().filter(name => !had.has(name)));
process.exit(failed ? 1 : 0);
