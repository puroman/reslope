/** Looks into the app that package.mjs has made, and runs one that differs only in its first file: `bun run --cwd apps/desktop package` does both. */
import { getCurrentFuseWire } from "@electron/fuses";
import { Database } from "bun:sqlite";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, it } from "node:test";
import { check } from "../parts/files.mjs";
import { makeProject, startAgent, wordsOf } from "../parts/agent.mts";
import { openApp, openProgram } from "../parts/open-app.mts";
import { inside } from "./mac.mjs";
import { fuses, identifier, pack } from "./package.mjs";
import { checkSignature, contents } from "./sign.mjs";

const mac = process.platform === "darwin", windows = process.platform === "win32", root = resolve(import.meta.dirname, "../../.."), { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const folder = join(import.meta.dirname, "dist/app", `Reslope-${process.platform}-${process.arch}`), { program, resources } = inside(folder);
/** A short path, for the sockets. The app in it asks GitHub for no newer version. */
function newProfile() {
  const path = realpathSync(mkdtempSync(windows ? join(tmpdir(), "reslope-") : "/tmp/reslope-"));
  writeFileSync(join(path, "updates.json"), `{ "on": false }`);
  return path;
}
const profile = newProfile(), older = newProfile();
let tried = "";
before(async () => { tried = await pack({ test: true }); });
after(() => { for (const path of [profile, older, tried]) rmSync(path, { recursive: true, force: true, maxRetries: 10 }); });

/** The archive begins with the list of its files. */
function archive(path: string) {
  type Entry = { files?: Record<string, Entry>; offset?: string; size?: number };
  const bytes = readFileSync(path), start = 8 + bytes.readUInt32LE(4), files = new Map<string, () => string>();
  (function walk({ files: entries = {} }: Entry, at: string) {
    for (const [name, entry] of Object.entries(entries)) {
      if (entry.files) walk(entry, at + name + "/");
      else files.set(at + name, () => bytes.toString("utf8", start + Number(entry.offset), start + Number(entry.offset) + entry.size!));
    }
  })(JSON.parse(bytes.toString("utf8", 16, 16 + bytes.readUInt32LE(12))), "");
  return files;
}

it("holds the app, the parts of a library and all terms, and nothing else", async () => {
  const files = archive(join(resources, "app.asar")), names = [...files.keys()];
  assert.deepEqual(names.filter(name => !name.startsWith("dist/")), ["package.json"]);
  for (const name of ["dist/main.js", "dist/app/preload.cjs", "dist/interface/index.html", "dist/interface/THIRD-PARTY.txt"]) assert.ok(files.has(name), name);
  // The data folder of a person has this name. It stays when the identifier changes.
  const { productName, main } = JSON.parse(files.get("package.json")!());
  assert.deepEqual([productName, main], ["Reslope", "dist/main.js"]);
  assert.deepEqual(readdirSync(resources).filter(name => !name.endsWith(".lproj")).sort(), [...mac ? ["Assets.car"] : [], "LICENSE.electron.txt", "LICENSES.chromium.html", ...windows ? ["LICENSES.txt"] : [], "app.asar", "cli", ...mac ? ["electron.icns"] : [], ...windows ? ["icon.ico"] : ["local"], ...mac ? [] : ["spelling"], ...windows ? ["version.json"] : []]);
  if (!windows) assert.deepEqual(check(join(resources, "local"), root), []);
  // In a folder whose files would make another Bun run something else.
  const project = makeProject(join(profile, "elsewhere"), "tsconfig.json"), command = join(resources, "cli/bin", windows ? "reslope.exe" : "reslope");
  assert.equal(execFileSync(command, ["--version"], { cwd: project.folder, encoding: "utf8" }).trim(), version);
  assert.equal(JSON.parse(execFileSync(command, ["command-line"], { cwd: project.folder, encoding: "utf8" })).program, command);
  assert.match(execFileSync(command, ["mcp", "--help"], { encoding: "utf8" }), /MCP/);
  assert.ok(!project.ran());
  const { version: _, ...wire } = await getCurrentFuseWire(program);
  assert.deepEqual(wire, Object.fromEntries(Object.entries(fuses).map(([fuse, on]) => [fuse, (on ? "1" : "0").charCodeAt(0)])));
  // Electron compares the archive with this at the start, and each part of it when it reads that.
  const bytes = readFileSync(join(resources, "app.asar")), hash = createHash("sha256").update(bytes.subarray(16, 16 + bytes.readUInt32LE(12))).digest("hex");
  if (windows) {
    assert.ok(readFileSync(program).includes(JSON.stringify([{ file: "resources\\app.asar", alg: "SHA256", value: hash }])));
    for (const name of ["fflate@", "react@"]) assert.ok(readFileSync(join(resources, "LICENSES.txt"), "utf8").includes("\n" + name), name);
    const about = execFileSync("powershell", ["-NoProfile", "-Command", "$i = (Get-Item -LiteralPath $env:RESLOPE_PROGRAM).VersionInfo; $i.ProductName, $i.ProductVersion, $i.FileDescription, $i.CompanyName -join '|'"], { encoding: "utf8", env: { ...process.env, RESLOPE_PROGRAM: program } });
    assert.equal(about.trim(), ["Reslope", version, "Reslope", "Reslope"].join("|"));
  }
  if (!mac) return;
  const about = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", join(resources, "../Info.plist")], { encoding: "utf8" }));
  assert.deepEqual([about.CFBundleIdentifier, about.CFBundleName, about.CFBundleShortVersionString, about.LSMinimumSystemVersion, about.ElectronSquirrelPreventDowngrades], [identifier, "Reslope", version, "13.0", true]);
  assert.deepEqual(about.CFBundleURLTypes, [{ CFBundleURLName: "Reslope", CFBundleURLSchemes: ["dev.reslope.desktop"] }]);
  // macOS itself says on an Intel Mac that the app is not supported there, because no part of it is for that processor.
  assert.deepEqual(about.ElectronAsarIntegrity, { "Resources/app.asar": { algorithm: "SHA256", hash } });
  assert.equal(execFileSync("lipo", ["-archs", program], { encoding: "utf8" }).trim(), "arm64");
  // The layers of the icon for macOS 26 and later, and one picture for the systems before it.
  assert.equal(about.CFBundleIconName, "Reslope");
  assert.match(execFileSync("assetutil", ["--info", join(resources, "Assets.car")], { encoding: "utf8" }), /"Name" : "Reslope"/);
  const icon = join(profile, "icon.png");
  execFileSync("sips", ["-s", "format", "png", join(resources, about.CFBundleIconFile), "--out", icon], { stdio: "ignore" });
  assert.equal(readFileSync(icon).readUInt32BE(16), 1024);
});

it("notices a changed file, a program with more rights or fewer rules, and another developer", { skip: !mac }, () => {
  const copy = join(older, "Reslope.app"), local = "Contents/Resources/local/", sign = (path: string, ...more: string[]) => execFileSync("codesign", ["--sign", "-", "--force", "--timestamp=none", ...more, join(copy, local, path)], { stdio: "ignore" });
  // A copy like this shares its bytes with the app until one of them changes.
  execFileSync("cp", ["-Rc", join(resources, "../.."), copy]);
  const made = contents(copy), faults = () => checkSignature(copy, made).map(fault => fault.replaceAll(copy, "").trim());
  assert.deepEqual(faults(), []);
  assert.ok(checkSignature(copy, made, "TEAM").includes(local + "bin/bun is signed by somebody else"));
  // Sealed again, the app as a whole is valid, and only the two files themselves are not.
  const broken = ["bin/bun", "postgres/lib/postgresql/plpgsql.dylib"], whole = new Map(broken.map(path => [path, readFileSync(join(copy, local, path))]));
  for (const [path, bytes] of whole) {
    const changed = Buffer.from(bytes);
    changed[changed.length >> 1] ^= 1;
    writeFileSync(join(copy, local, path), changed);
  }
  sign("../../..", "--preserve-metadata=entitlements,flags");
  assert.deepEqual(faults().map(fault => fault.split(": ")[0]).sort(), broken.map(path => `${local}${path} is not as it was signed`));
  for (const [path, bytes] of whole) writeFileSync(join(copy, local, path), bytes);
  sign("../../..", "--preserve-metadata=entitlements,flags");
  assert.deepEqual(faults(), []);
  sign("bin/keeper");
  sign("bin/bun", "--options", "runtime", "--entitlements", join(import.meta.dirname, "../../../node_modules/@electron/osx-sign/entitlements/default.darwin.plist"));
  appendFileSync(join(copy, local, "version.json"), " ");
  const [seal, ...others] = faults();
  assert.match(seal, /a sealed resource is missing or invalid/);
  const own = "com.apple.security.", ours = own + "cs.allow-jit, " + own + "cs.disable-library-validation";
  assert.deepEqual(others.map(fault => fault.replace(/(?<=allow-jit, ).*(?= and not)/, "…")), [
    local + "version.json has changed",
    // For the app's own program, macOS looks at the whole app.
    "Contents/MacOS/Reslope is not as it was signed: /Contents/MacOS/Reslope: a sealed resource is missing or invalid", `${local}bin/bun may do ${own}cs.allow-jit, … and not ${ours}`,
    `${local}bin/keeper may do nothing and not ${own}cs.disable-library-validation`, local + "bin/keeper has no hardened runtime",
  ]);
  // Apple's answer about a signed app. In an app without a developer, nobody has put it there.
  const ticket = "Contents/CodeResources has changed";
  writeFileSync(join(copy, "Contents/CodeResources"), "");
  assert.ok(faults().includes(ticket));
  assert.ok(!checkSignature(copy, made, "TEAM").includes(ticket));
  // A program for two processors, as those of macOS itself are.
  copyFileSync("/usr/bin/true", join(copy, local, "bin/keeper"));
  assert.throws(() => contents(copy), /^Error: Contents\/Resources\/local\/bin\/keeper: for another processor$/);
  rmSync(copy, { recursive: true });
});

it("ends before it shows anything when somebody wants to debug it from outside or log its network", async () => {
  for (const value of ["--remote-debugging-port=0", "-remote-debugging-port=0", "--remote-debugging-port", "--remote-debugging-pipe", "--log-net-log=" + join(older, "net.json"), ...windows ? ["/remote-debugging-port=0"] : []]) {
    const app = openProgram(inside(tried).program, older, [value]), late = setTimeout(() => app.kill("SIGKILL"), 20_000);
    assert.deepEqual(await app.gone, [1, null], value);
    clearTimeout(late);
    // Chromium writes the first two for an open port and for the log, and the app the third with its window.
    for (const name of ["DevToolsActivePort", "net.json", "window.json", "Partitions"]) assert.ok(!existsSync(join(older, name)), `${value} ${name}`);
  }
});

it("opens on Windows without a library on this computer, and offers only a server", { skip: !windows }, async () => {
  const app = openProgram(inside(tried).program, profile, ["--local-parts=" + profile]);
  try {
    let text = "";
    for (const end = Date.now() + 30_000; !text.includes("Welcome to Reslope"); await Bun.sleep(50)) {
      assert.ok(Date.now() < end && app.exitCode === null, "There is no first screen\n" + text);
      text = await app.ask<string>("run", 0, "document.body.innerText").catch(() => "");
    }
    assert.match(text, /Add a server to see your team’s work\./);
    assert.doesNotMatch(text, /This computer/);
    assert.ok(!existsSync(join(profile, "library")));
    assert.deepEqual(app.faults, []);
  } finally {
    app.kill();
    await app.gone;
  }
});

it("checks English spelling with a dictionary of its own, and no other language", { skip: mac }, async () => {
  // The language of Windows itself is the one of the person at this computer.
  for (const [system, language] of windows ? [["", "en-US"]] : [["en_GB", "en-GB"], ["de_DE", ""]]) {
    const path = newProfile(), app = openProgram(inside(tried).program, path, [], { LANGUAGE: system });
    try {
      for (const end = Date.now() + 30_000; !await app.ask("run", 0, `document.body.innerText.includes("Welcome")`).catch(() => false); await Bun.sleep(50)) assert.ok(Date.now() < end && app.exitCode === null, "There is no first screen");
      type Found = { misspelledWord: string; dictionarySuggestions: string[] };
      const look = (x: number) => app.ask<Found>("spelling", 0, x, 25);
      let found: Found;
      // A page gets the dictionary a moment after its start, and the checker does not go back to what was written before.
      const end = Date.now() + 20_000;
      do {
        await app.ask("run", 0, `{
          document.querySelector("#words")?.remove();
          const field = document.body.appendChild(Object.assign(document.createElement("textarea"), { id: "words" }));
          field.style.cssText = "position: fixed; inset: 0 auto auto 0; z-index: 9999; width: 400px; height: 100px; font-size: 40px";
          field.focus();
        }`);
        await app.ask("focus", 0);
        await app.ask("write", 0, "speling colour ");
        await Bun.sleep(1000);
        found = await look(40);
      } while (language && !found.misspelledWord && Date.now() < end);
      assert.equal(await app.ask("run", 0, `document.querySelector("#words").value`), "speling colour ");
      assert.deepEqual([found.misspelledWord, found.dictionarySuggestions.includes("spelling"), await app.ask("dictionaries")], language ? ["speling", true, ["initialized " + language]] : ["", false, []]);
      assert.equal((await look(200)).misspelledWord, language === "en-US" ? "colour" : "");
      assert.deepEqual(existsSync(join(path, "Dictionaries")) ? readdirSync(join(path, "Dictionaries")).map(name => name.slice(0, 5)) : [], language ? [language] : []);
      assert.deepEqual(app.faults, []);
    } finally {
      app.kill();
      await app.gone;
      rmSync(path, { recursive: true, force: true, maxRetries: 10 });
    }
  }
});

it("runs a library with the parts inside, without a switch, and lets a connected agent in", { skip: windows }, async () => {
  const path = join(profile, "this-computer.log"), log = () => existsSync(path) ? readFileSync(path, "utf8") : "";
  let address = "", agent: Awaited<ReturnType<typeof startAgent>> | undefined;
  for (const first of [true, false]) {
    // A packed app does not listen to the switch for other parts, and does not become a Node that runs any code.
    const begin = log().length, app = openProgram(inside(tried).program, profile, ["--local-parts=/nowhere"], { ELECTRON_RUN_AS_NODE: "1", ELECTRON_EXTRA_LAUNCH_ARGS: "--remote-debugging-port=0" }), said = () => log().slice(begin);
    const until = async (ready: () => unknown, what: string) => {
      for (const end = Date.now() + 30_000; !await ready(); await Bun.sleep(50)) assert.ok(Date.now() < end && app.exitCode === null, what + "\n" + said());
    };
    try {
      const pick = `document.querySelectorAll(".pick")[1]`;
      if (first) {
        await until(() => app.ask("run", 0, `!!${pick}`).catch(() => false), "There is no library to choose");
        await app.ask("run", 0, pick + ".click()");
      }
      await until(async () => (await app.ask<number[]>("order").catch(() => [])).at(-1) === 1, "The page is not there");
      const { origin } = new URL(await app.ask("address", 1));
      assert.equal(origin, address ||= origin);
      // Only tools for development read switches from the environment.
      assert.ok(!existsSync(join(profile, "DevToolsActivePort")));
      const commands = execFileSync("ps", ["-axww", "-o", "ppid=,command="], { encoding: "utf8" }).split("\n").map(line => line.trim()).filter(line => line.startsWith(app.pid + " "));
      for (const part of ["bin/keeper", "bin/bun"]) assert.ok(commands.some(line => line.includes(join(inside(tried).resources, "local", part))), part + " is not from the app\n" + commands.join("\n"));
      if (first) {
        const { agents: [{ text }] } = await app.ask<{ agents: { text: string }[] }>("run", 0, `reslope.connectAgent("claude").then(() => reslope.library())`), { start } = wordsOf(text, profile);
        assert.equal(start[2], join(inside(tried).resources, "local/bin/bun"));
        const project = makeProject(join(profile, "project"), "tsconfig.json");
        agent = await startAgent(start, { cwd: project.folder });
        assert.ok(!project.ran());
      }
      // The same bridge, also after the restart of the app.
      const answer = await agent!.call("reslope_find", { query: "tide" });
      assert.ok(!answer.failed, answer.text);
      app.kill();
      assert.deepEqual(await app.gone, [0, null]);
      assert.match(said(), /Stopped after \d+ ms\n$/);
      assert.deepEqual(app.faults, []);
    } finally {
      app.kill("SIGKILL");
      if (!first || app.exitCode) agent?.child.kill("SIGKILL");
    }
  }
  // Nothing was written into the app.
  assert.deepEqual(check(join(inside(tried).resources, "local"), root), []);
});

it("keeps the cookies of an app that did not encrypt them, and encrypts all that it writes", { skip: windows }, async () => {
  const parts = join(inside(tried).resources, "local");
  for (const [name, open, encrypted] of [["before", () => openApp(older, parts), false], ["after", () => openProgram(inside(tried).program, older), true], ["last", () => openProgram(inside(tried).program, older), true]] as const) {
    const app = open();
    try {
      const until = async (ready: () => Promise<unknown>) => { for (const end = Date.now() + 30_000; !await ready().catch(() => false); await Bun.sleep(50)) assert.ok(Date.now() < end && app.exitCode === null, name); };
      if (name === "before") {
        await until(() => app.ask("run", 0, `!!document.querySelectorAll(".pick")[1]`));
        await app.ask("run", 0, `document.querySelectorAll(".pick")[1].click()`);
      }
      await until(async () => (await app.ask<number[]>("order")).at(-1) === 1);
      const cookies = await app.ask<string>("run", 1, `document.cookie = "${name}=1; max-age=9999"; document.cookie`);
      assert.deepEqual(cookies.split("; ").sort(), { before: ["before=1"], after: ["after=1", "before=1"], last: ["after=1", "before=1", "last=1"] }[name]);
      app.kill();
      assert.deepEqual(await app.gone, [0, null]);
    } finally { app.kill("SIGKILL"); }
    const file = new Database(join(older, "Partitions/this-computer/Cookies"), { readonly: true });
    const row = file.query("SELECT value, length(encrypted_value) > 0 AS encrypted FROM cookies WHERE name = ?").get(name);
    file.close();
    assert.deepEqual(row, encrypted ? { value: "", encrypted: 1 } : { value: "1", encrypted: 0 });
  }
});
