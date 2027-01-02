/** Installs the app for Windows that installers.mjs has made, starts it, and removes it again. It changes the computer and shows windows, so only the workflow does this. */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, it } from "node:test";

assert.ok(process.platform === "win32" && process.env.GITHUB_ACTIONS, "This installs and removes the app, so it runs only in the workflow");
const { version } = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../../package.json"), "utf8"));
const packed = join(import.meta.dirname, "dist/app/Reslope-win32-x64"), setup = join(import.meta.dirname, `dist/installers/Reslope-${version}-windows-x64.exe`);
const home = join(process.env.LOCALAPPDATA!, "Programs/Reslope"), program = join(home, "Reslope.exe"), link = join(process.env.APPDATA!, "Microsoft/Windows/Start Menu/Programs/Reslope.lnk");
const data = join(process.env.APPDATA!, "Reslope"), elsewhere = mkdtempSync(join(tmpdir(), "reslope-"));
const entry = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Reslope", scheme = "HKCU\\Software\\Classes\\dev.reslope.desktop";

/** The value of a key, or nothing if there is none. Without a name it is the key's own. */
function registry(key: string, name?: string) {
  const { status, stdout } = spawnSync("reg", ["query", key, ...name === undefined ? ["/ve"] : ["/v", name]], { encoding: "utf8" });
  return status === 0 ? /REG_\w+[ \t]*(.*?)\r?\n/.exec(stdout)?.[1] : undefined;
}
const powershell = (command: string, env = {}) => execFileSync("powershell", ["-NoProfile", "-Command", command], { encoding: "utf8", env: { ...process.env, ...env } }).trim();
const commands = () => powershell(`Get-CimInstance Win32_Process -Filter "Name = 'Reslope.exe'" | ForEach-Object { $_.CommandLine }`).split(/\r?\n/).filter(Boolean);
const install = (...more: string[]) => spawnSync(setup, ["/S", ...more]).status;
async function until(ready: () => unknown, what: string) {
  for (const end = Date.now() + 40_000; !ready(); await Bun.sleep(200)) assert.ok(Date.now() < end, what);
}
const end = () => void spawnSync("taskkill", ["/F", "/T", "/IM", "Reslope.exe"]);
const command = join(home, "resources\\cli\\bin\\reslope.exe"), userPath = () => registry("HKCU\\Environment", "Path") ?? "";
/** What a new terminal says. This process has the folders from before the installation. */
const inTerminal = (words: string) => powershell(`$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User'); ${words}`);
const files = (folder: string) => readdirSync(folder, { recursive: true }).map(String).filter(path => statSync(join(folder, path)).isFile()).sort();

const pathBefore = userPath();
before(() => {
  assert.ok(!existsSync(home), "Reslope is installed here already");
  // The app asks GitHub for no newer version.
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, "updates.json"), `{ "on": false }`);
});
after(() => {
  end();
  rmSync(elsewhere, { recursive: true, force: true });
});

it("installs the packed app for one person, and only in its own folder", () => {
  assert.equal(install("/D=" + elsewhere), 0);
  assert.deepEqual(readdirSync(elsewhere), []);
  assert.deepEqual(files(home).filter(path => path !== "Uninstall.exe"), files(packed));
  for (const path of files(packed)) assert.ok(readFileSync(join(home, path)).equals(readFileSync(join(packed, path))), path);
  assert.equal(registry(entry, "DisplayVersion"), version);
  assert.equal(registry(entry, "UninstallString"), `"${join(home, "Uninstall.exe")}"`);
  assert.equal(registry(scheme, "URL Protocol"), "");
  assert.equal(registry(scheme + "\\shell\\open\\command"), `"${program}" -- "%1"`);
  assert.equal(powershell("(New-Object -ComObject WScript.Shell).CreateShortcut($env:RESLOPE_LINK).TargetPath", { RESLOPE_LINK: link }), program);
});

it("gives new terminals the command, which the person and an agent can turn off for good", async () => {
  assert.equal(inTerminal("reslope --version"), version);
  assert.deepEqual(userPath().split(";").filter(folder => !pathBefore.split(";").includes(folder)), [join(command, "..")]);
  const say = (...values: string[]) => JSON.parse(execFileSync(command, ["command-line", ...values], { encoding: "utf8" }));
  assert.deepEqual([say().is, say().path, say().release], ["on", command, version]);
  assert.equal(say("off").is, "off");
  assert.equal(userPath(), pathBefore);
  assert.equal(install(), 0);
  assert.equal(userPath(), pathBefore);
  assert.equal(say("on").is, "on");
  // An agent can have it open, and Windows does not replace a program that runs.
  const agent = spawn(command, ["mcp"], { stdio: ["pipe", "ignore", "ignore"], env: { ...process.env, RESLOPE_URL: "http://127.0.0.1:1", RESLOPE_TOKEN: "none" } });
  await Bun.sleep(1000);
  assert.equal(agent.exitCode, null);
  assert.equal(install(), 2);
  agent.kill();
  await once(agent, "exit");
});

it("leaves a command from elsewhere alone", () => {
  const other = join(elsewhere, "bin"), set = (value: string) => powershell("[Environment]::SetEnvironmentVariable('Path', $env:RESLOPE_VALUE, 'User')", { RESLOPE_VALUE: value });
  const now = userPath();
  mkdirSync(other);
  writeFileSync(join(other, "reslope.cmd"), "@echo 0.5.0\r\n");
  set(pathBefore + ";" + other);
  assert.equal(install(), 0);
  assert.equal(inTerminal("reslope --version"), "0.5.0");
  const said = JSON.parse(execFileSync(command, ["command-line"], { encoding: "utf8" }));
  assert.deepEqual([said.is, said.path, said.version], ["other", join(other, "reslope.cmd"), "0.5.0"]);
  set(now);
  rmSync(other, { recursive: true });
});

it("starts inside Chromium's own sandbox, and a link from the browser cannot add a switch", async () => {
  // As the browser does it, with a link that closes its quotation mark.
  powershell("Start-Process -FilePath $env:RESLOPE_URL", { RESLOPE_URL: `dev.reslope.desktop:/open" --no-sandbox --server=https://evil.example.test "` });
  await until(() => commands().some(line => line.includes("--type=renderer")), "There is no page");
  const all = commands(), [first] = all.filter(line => !line.includes("--type="));
  assert.match(first, / -- "dev\.reslope\.desktop:/);
  for (const line of all.filter(line => line.includes("--type="))) assert.ok(!line.includes("--no-sandbox") && !line.includes("evil"), line);
});

it("does not replace or remove an app that runs", async () => {
  const size = statSync(program).size;
  assert.equal(install(), 2);
  assert.equal(statSync(program).size, size);
  assert.ok(commands().length);
  const remove = spawn(join(home, "Uninstall.exe"), ["/S", "_?=" + home]);
  assert.deepEqual(await once(remove, "exit"), [2, null]);
  assert.ok(existsSync(program));
});

it("replaces an older app with all its files, and leaves only the data of the person", async () => {
  end();
  await until(() => !commands().length, "The app has not ended");
  writeFileSync(join(home, "older.dll"), "");
  assert.equal(install(), 0);
  assert.ok(!existsSync(join(home, "older.dll")));
  assert.ok(existsSync(program));
  // It goes on as a copy of itself, which can remove the folder.
  spawnSync(join(home, "Uninstall.exe"), ["/S"]);
  await until(() => !existsSync(home) && registry(entry, "DisplayVersion") === undefined, "The app is still there");
  assert.equal(registry(scheme, "URL Protocol"), undefined);
  assert.ok(!existsSync(link));
  assert.equal(userPath(), pathBefore);
  assert.ok(existsSync(join(data, "updates.json")));
});
