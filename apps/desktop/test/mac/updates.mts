// A local Squirrel.Mac feed and two packed, disposable apps. Run by hand on an idle Mac, never in a release.
import { flipFuses, FuseV1Options as Fuse, FuseVersion } from "@electron/fuses";
import { packager } from "@electron/packager";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { cpSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { homedir, loadavg } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { listen } from "../server.mts";
import { build } from "../../build.mjs";
import { fuses } from "../../package/package.mjs";
import { files, gather } from "../../package/release.mjs";
import { signing } from "../../package/sign.mjs";

const run = (tool: string, ...args: string[]) => execFileSync(tool, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const read = (path: string) => readFileSync(path, "utf8"), json = (path: string) => JSON.parse(read(path));
const desktop = resolve(import.meta.dirname, "../.."), applications = join(homedir(), "Applications"), library = join(homedir(), "Library");
async function available(limit: number) {
  assert.equal(process.platform + "-" + process.arch, "darwin-arm64");
  for (let end = Date.now() + 600_000; ; await pause(5000)) {
    const busy = run("ps", "-axo", "comm=").match(/(?:^|\/)(xcodebuild|swift|swiftc|swift-build|swift-test|swift-frontend|pytest|qemu-system-.*)$/m);
    const pytest = /^(?:\S*\/)?[Pp]ython[.\d]* .*?\bpytest\b/m.test(run("ps", "-axww", "-o", "args="));
    const load = loadavg()[0];
    if (!busy && !pytest && load < limit) {
      console.log("Mac available, load", load.toFixed(2));
      break;
    }
    assert.ok(Date.now() < end, "Another job needs this Mac or the load is at least " + limit);
  }
  assert.ok(Number(run("df", "-g", desktop).split("\n")[1].split(/\s+/)[3]) > 12, "Need over 12 GB free");
}
await available(6);
const name = "UpdateTest" + randomBytes(6).toString("hex"), id = "dev.reslope." + name.toLowerCase();
const work = realpathSync(mkdtempSync("/tmp/reslope-update-")), profile = join(work, "profile"), dir = join(work, "app");
const created = !existsSync(applications), folder = join(applications, name), installed = join(folder, name + ".app");
const first = "1.0.0", next = "1.0.1", events = join(work, "events"), cache = join(library, "Caches", id + ".ShipIt");
const requirement = (identifier: string) => 'identifier "' + identifier + '"';
function sign(app: string, identifier: string) {
  run("codesign", "-f", "-s", "-", "--preserve-metadata=entitlements,flags,runtime", "-i", identifier, "-r=designated => " + requirement(identifier), app);
  run("codesign", "--verify", "--strict", "--deep", "-R=" + requirement(identifier), app);
}

// Only the copies in work get this entry point, feed and identity. No arguments or environment variables select them.
async function pack(version: string) {
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name, productName: name, version, type: "module", main: "update-app.mjs" }));
  const options = await signing("-", work);
  const [out] = await packager({
    dir, out: join(work, version), name, appBundleId: id, appVersion: version, asar: true, prune: false, quiet: true,
    electronVersion: json(join(desktop, "package.json")).devDependencies.electron,
    download: { cacheRoot: join(work, "electron"), checksums: json(resolve(desktop, "../../node_modules/electron/checksums.json")) },
    extendInfo: { LSUIElement: true, ElectronSquirrelPreventDowngrades: true }, extraResource: join(desktop, "parts/dist/local"),
    // The entitlements for the main program and its helpers are keyed by their names in the release.
    osxSign: { ...options, optionsForFile: path => options.optionsForFile(path.replaceAll(name, "Reslope")) },
    afterCopyExtraResources: [async ({ buildPath }) => {
      const app = join(buildPath, name + ".app"), parts = join(app, "Contents/Resources/local/version.json");
      writeFileSync(parts, JSON.stringify({ ...json(parts), release: version }));
      await flipFuses(app, { version: FuseVersion.V1, strictlyRequireAllFuses: true, ...fuses, [Fuse.EnableCookieEncryption]: false });
    }],
  });
  const app = join(out, name + ".app"), plist = join(app, "Contents/Info.plist");
  assert.equal(run("plutil", "-extract", "CFBundleIdentifier", "raw", plist), id);
  assert.equal(run("plutil", "-extract", "CFBundleName", "raw", plist), name);
  sign(app, id);
  return app;
}

const requests: string[] = [];
let scenario = "", feed = "";
const list = "/latest/download/releases.json";
const server = createServer(({ url }, response) => {
  requests.push(url!);
  response.setHeader("Cache-Control", "no-store");
  if (url === list && scenario !== "404") return void response.writeHead(200, { "Content-Type": "application/json" }).end(feed);
  if (url?.endsWith(".zip")) {
    const file = join(work, scenario === "other" ? "other.zip" : "update.zip");
    createReadStream(file, scenario === "broken" ? { end: 1023 } : {}).pipe(response);
  } else response.writeHead(404).end();
});
const base = await listen(server);
function closeFeed() {
  server.closeAllConnections();
  return once(server.close(), "close");
}
// Use the actual release writer. Only the host of the ZIP changes.
function release(version: string) {
  const path = mkdtempSync(join(work, "feed-"));
  for (const file of files(version)) writeFileSync(join(path, file), "");
  gather(version, path);
  return read(join(path, "releases.json")).replace("https://github.com/puroman/reslope/releases", base);
}

const log = join(profile, "this-computer.log"), database = join(profile, "library/database-18");
const messages = () => read(events).trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
async function until(ok: () => boolean, what: string) {
  for (let end = Date.now() + 90000; !ok(); await pause(150)) {
    if (Date.now() > end) throw Error("Timed out: " + what);
  }
}
const processes = () => run("ps", "-axo", "pid=,comm=").split("\n").filter(line => line.includes(name + ".app/") || line.includes(id + ".ShipIt"));
async function start(app: string, version: string, action: string, expected: string) {
  await available(action === "restart" ? 6 : 8);
  writeFileSync(events, "");
  writeFileSync(join(work, "action"), action);
  const program = join(app, "Contents/MacOS", name);
  const child = spawn(program, [], { stdio: ["ignore", "ignore", "inherit"] });
  await until(() => child.exitCode !== null || child.signalCode !== null, "quit");
  assert.equal(child.exitCode, 0);
  if (action === "restart" && messages().some(row => row.updates?.is === "ready")) {
    await until(() => messages().some(row => row.version === next && row.quit), "ShipIt relaunch");
  }
  await until(() => !processes().length, "exit");
  const all = messages(), started = all.filter(row => row.started), checked = all.filter(row => row.updates);
  assert.ok(started.length, "The test entry point did not start");
  assert.equal(started[0].started, program);
  assert.equal(started[0].installed, app === installed);
  assert.ok(checked[0], "The app did not finish its checks");
  assert.equal(checked[0].updates.version, version);
  assert.equal(checked[0].updates.is, expected);
  assert.equal(checked[0].updates.on, action !== "off");
  if (["ready", "failed", "found"].includes(expected)) assert.equal(checked[0].updates.next, next);
  if (expected === "failed") {
    const reason = all.find(row => row.refused)?.refused;
    if (action === "other") assert.match(reason, /code signature|code requirement/i);
    console.log(action, reason);
  }
  assert.ok(!all.some(row => row.failure));
  console.log(action, checked.map(row => row.version + " pid " + row.pid + " " + row.updates.is).join(" -> "));
  if (action === "restart") {
    assert.equal(started.length, 2);
    assert.notEqual(started[0].pid, started[1].pid);
    assert.equal(started[1].started, program);
    assert.equal(checked[1].updates.version, next);
    assert.equal(checked[1].updates.is, "newest");
  } else assert.equal(started.length, 1);
  assert.equal(checked.length, started.length);
  assert.match(read(log), /Stopped after \d+ ms\s*$/);
  assert.ok(!existsSync(database + "/postmaster.pid"));
}

async function trial(source: string, action: string, expected: string, offered = next) {
  console.log("Trying", action);
  scenario = action;
  requests.length = 0;
  feed = release(offered);
  const app = action === "outside" ? source : installed, swap = expected === "ready";
  if (!existsSync(app)) run("ditto", source, installed);
  if (action === "off") assert.deepEqual(json(join(profile, "updates.json")), { on: false });
  const before = existsSync(log) ? read(log).length : 0;
  if (action === "offline") await closeFeed();
  await start(app, first, action, expected);
  if (action === "offline") await once(server.listen(Number(new URL(base).port), "127.0.0.1"), "listening");
  if (action === "off") rmSync(join(profile, "updates.json"));
  const zip = requests.filter(path => path.endsWith(".zip"));
  if (swap || expected === "failed") assert.ok(zip.length);
  else assert.deepEqual(requests, action === "off" || action === "offline" ? [] : [list]);
  const plist = join(app, "Contents/Info.plist"), installedVersion = () => run("plutil", "-extract", "CFBundleShortVersionString", "raw", plist);
  if (swap) {
    await until(() => installedVersion() === next, "installed version");
    if (action === "quit") await start(app, next, "reopen", "newest");
    assert.match(read(log).slice(before), /Stopped after [^\n]+[\s\S]*Copied the database before the update[\s\S]*Running at/);
    assert.deepEqual(json(join(profile, "library/opened-by.json")), { release: next });
    assert.ok(!existsSync(database + ".before-update"));
    console.log(action, "clean stop, database copied before opening, copy removed");
  }
  assert.equal(installedVersion(), swap ? next : first);
  run("codesign", "--verify", "--deep", "--strict", "-R=" + requirement(id), app);
  console.log("ok", action, expected, requests.length, "requests,", zip.length, "ZIP,", installedVersion(), "library and sign-in intact");
}

try {
  console.log(name, id);
  if (created) mkdirSync(applications);
  mkdirSync(folder, { mode: 0o700 });
  mkdirSync(profile);
  await build();
  cpSync(join(desktop, "dist"), join(dir, "dist"), { recursive: true });
  const main = join(dir, "dist/main.js"), original = "https://github.com/puroman/reslope/releases";
  assert.ok(read(main).includes(original));
  writeFileSync(main, read(main).replaceAll(original, base));
  writeFileSync(join(dir, "test.json"), JSON.stringify({ work, first, name }));
  run(process.execPath, "build", join(import.meta.dirname, "update-app.mjs"), "--target=node", "--format=esm", "--external=electron", "--outfile=" + join(dir, "update-app.mjs"));
  const source = await pack(first), replacement = await pack(next);
  const zip = (file: string) => run("ditto", "-c", "-k", "--norsrc", "--noextattr", "--keepParent", replacement, join(work, file));
  zip("update.zip");
  sign(replacement, id + ".other");
  assert.notEqual(spawnSync("codesign", ["--verify", "-R=" + requirement(id), replacement]).status, 0);
  zip("other.zip");
  rmSync(replacement, { recursive: true });
  await trial(source, "restart", "ready");
  rmSync(installed, { recursive: true });
  rmSync(profile, { recursive: true });
  mkdirSync(profile);
  await trial(source, "same", "newest", first);
  await trial(source, "older", "newest", "0.9.9");
  await trial(source, "404", "silent");
  await trial(source, "offline", "silent");
  await trial(source, "off", "unknown");
  await trial(source, "outside", "found");
  await trial(source, "broken", "failed");
  await trial(source, "other", "failed");
  await trial(source, "quit", "ready");
} catch (error) {
  if (existsSync(events)) console.error(messages(), requests);
  if (existsSync(log)) console.error(read(log).slice(-1500));
  throw error;
} finally {
  if (server.listening) await closeFeed();
  for (const line of processes()) process.kill(Number(line.trim().split(/\s+/)[0]), "SIGTERM");
  await until(() => !processes().length, "cleanup");
  const job = id + ".ShipIt", systemCache = run("getconf", "DARWIN_USER_CACHE_DIR");
  if (spawnSync("launchctl", ["list", job]).status === 0) run("launchctl", "remove", job);
  // cfprefsd can write the file back after the last process has exited.
  if (spawnSync("defaults", ["read", id]).status === 0) run("defaults", "delete", id);
  for (const path of [folder, work, cache, join(systemCache, id), join(systemCache, id + ".helper"),
    join(library, "Caches", id), join(library, "Application Support", name),
    join(library, "Preferences", id + ".plist"), join(library, "HTTPStorages", id), join(library, "Saved Application State", id + ".savedState")]) {
    rmSync(path, { force: true, recursive: true });
  }
  if (created) rmdirSync(applications);
  console.log("Cleaned up", name, "processes:", processes().length, "app:", existsSync(installed), "profile:", existsSync(profile), "ShipIt:", existsSync(cache));
}
