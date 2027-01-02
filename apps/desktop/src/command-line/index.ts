/**
 * The command `reslope` that comes with the app, and whether the terminals of this person find it.
 * The app, the installer for Windows and `reslope command-line` all use this, so an agent can do what the switch in Settings does.
 */
import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { delimiter, join, resolve } from "node:path";

/** `on` with `found: false` says that the command is there, and that no terminal looks in its folder. `other` is a `reslope` that the app did not install and never changes. */
export type CommandLine =
  | { is: "on"; path: string; found: boolean; fixed?: true }
  | { is: "off" }
  | { is: "other"; path: string; version?: string };

/** What this needs from the computer, so that a test can give it another one. */
export interface Computer {
  platform: NodeJS.Platform;
  home: string;
  /** The data folder of the app. */
  data: string;
  /** The program of the command inside the app. */
  program: string;
  /** The folders in which a new terminal looks. */
  folders(): Promise<string[]>;
  run(program: string, values: string[], env?: Record<string, string>, patience?: number): Promise<string>;
}

const mark = "# Made by the Reslope app, which removes it again.";
const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;
/** A file and not a link, because nobody tells the app when a Mac throws it away. */
const script = (program: string) => `#!/bin/sh
${mark}
program=${quote(program)}
[ -x "$program" ] && exec "$program" "$@"
rm -f "$0"
echo "The Reslope app is not at ${"$program"} any more, so this command has gone too." >&2
exit 127
`;

const isFile = (path: string) => stat(path).then(found => found.isFile(), () => false);
const real = (path: string) => realpath(path).catch(() => resolve(path));

/** The variable of this person alone. The value is read as it is written, so that %USERPROFILE% in it stays, and nothing else in it changes. Setting any variable tells Windows about the change. */
const windowsPath = `$ErrorActionPreference = 'Stop'
$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
$old = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
$folder = [regex]::Escape($env:RESLOPE_FOLDER)
$new = $old -replace "(?i)(?<=^|;)$folder;", '' -replace "(?i)(^|;)$folder$", ''
if ($env:RESLOPE_ON -eq '1') {
  if (!$new -or $new.EndsWith(';')) { $new += $env:RESLOPE_FOLDER + ';' } else { $new += ';' + $env:RESLOPE_FOLDER }
}
if ($new -ne $old) {
  $key.SetValue('Path', $new, 'ExpandString')
  [Environment]::SetEnvironmentVariable('RESLOPE_CHANGED', $null, 'User')
}`;
const powershell = ["-NoProfile", "-NonInteractive", "-Command"];

export function createCommandLine({ platform, home, data, program, folders, run }: Computer) {
  const windows = platform === "win32", mac = platform === "darwin", choice = join(data, "command-line.json");
  const names = windows ? ["reslope.exe", "reslope.cmd", "reslope.bat", "reslope.com"] : ["reslope"], own = join(program, "..");
  const isOwn = (folder: string) => windows && folder.toLowerCase() === own.toLowerCase();
  const isOurs = async (path: string) => await real(path) === await real(program) || !windows && (await readFile(path, "utf8").catch(() => "")).includes(mark);
  const wanted = async () => { try { return JSON.parse(await readFile(choice, "utf8")).on !== false; } catch { return true; } };
  /** Where the command goes on macOS: to the first of these that terminals look in and that this person can change. */
  const places = [join(home, ".local/bin"), "/usr/local/bin"];

  async function find() {
    const ours: string[] = [], others: string[] = [], looked = await folders();
    for (const folder of looked) for (const name of names) {
      const path = join(folder, name);
      if (await isFile(path)) (isOwn(folder) || await isOurs(path) ? ours : others).push(path);
    }
    return { ours, others, looked };
  }
  async function state(): Promise<CommandLine> {
    const { ours, others } = await find();
    // The first one is what a terminal starts.
    if (ours[0]) return { is: "on", path: ours[0], found: true, ...!windows && !mac && { fixed: true } };
    if (others[0]) {
      // Windows starts a .cmd only through a shell.
      const said = await (windows ? run("powershell.exe", [...powershell, "& $env:RESLOPE_OTHER --version"], { RESLOPE_OTHER: others[0] }) : run(others[0], ["--version"])).catch(() => ""), version = said.trim().match(/^\d+\.\d+\.\d+\S{0,40}$/)?.[0];
      return { is: "other", path: others[0], ...version && { version } };
    }
    const hidden = join(places[0], "reslope");
    return mac && await isFile(hidden) && await isOurs(hidden) ? { is: "on", path: hidden, found: false } : { is: "off" };
  }

  const changePath = (on: boolean) => run("powershell.exe", [...powershell, windowsPath], { RESLOPE_FOLDER: own, RESLOPE_ON: on ? "1" : "0" });
  async function put(folder: string) {
    await mkdir(folder, { recursive: true });
    const path = join(folder, "reslope"), text = script(program);
    if (await readFile(path, "utf8").catch(() => "") === text) return;
    await writeFile(path + ".new", text, { mode: 0o755 });
    await rename(path + ".new", path);
  }
  async function add() {
    const { ours, others, looked } = await find();
    if (others.length && !ours.length) return;
    if (windows) return void await changePath(true);
    // On Linux the package has the command, and only an administrator changes that.
    if (!mac) return;
    for (const folder of places) {
      const path = join(folder, "reslope");
      if (!looked.includes(folder) || await isFile(path) && !await isOurs(path)) continue;
      if (folder !== places[0] && !await access(folder, constants.W_OK).then(() => true, () => false)) continue;
      return put(folder);
    }
    if (!await isFile(join(places[0], "reslope")) || await isOurs(join(places[0], "reslope"))) await put(places[0]);
  }
  /** macOS asks the person for the password of an administrator, which can take them a while. */
  const asAdministrator = (command: string) => run("/usr/bin/osascript", ["-e", "on run argv", "-e", "do shell script (item 1 of argv) with administrator privileges", "-e", "end run", command], {}, 300_000);
  /** Only files that the app has made are removed. */
  async function remove() {
    if (windows) return void await changePath(false);
    if (!mac) return;
    for (const folder of places) {
      const path = join(folder, "reslope");
      if (!await isFile(path) || !await isOurs(path)) continue;
      await rm(path).catch(() => asAdministrator("rm -f " + quote(path)));
    }
  }

  return {
    state,
    /** At each start of the app, and after an installation: the command follows the app to its new place, unless the person has turned it off. */
    async start() { if (await wanted()) await add(); },
    async turn(on: boolean) {
      await mkdir(data, { recursive: true });
      await writeFile(choice, JSON.stringify({ on }) + "\n");
      await (on ? add() : remove());
      return state();
    },
    /** For a Mac whose terminals look in no folder that this person can change. The command goes where all terminals look. */
    async share() {
      const now = await state(), to = places[1], path = join(to, "reslope");
      if (!mac || now.is !== "on" || now.found || await isFile(path)) return now;
      await asAdministrator(`mkdir -p ${quote(to)} && cp ${quote(now.path)} ${quote(path)} && chmod 755 ${quote(path)}`);
      await rm(now.path);
      return state();
    },
    /** Before the app goes. What the person has chosen stays, like all of their data. */
    remove,
  };
}

/** A new terminal can look in other folders than this process does. */
async function foldersOf(platform: NodeJS.Platform, run: Computer["run"]) {
  const now = process.env.PATH ?? "";
  let found = now;
  if (platform === "win32") {
    const ask = "[Console]::OutputEncoding = [Text.Encoding]::UTF8; [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')";
    found = await run("powershell.exe", [...powershell, ask]).catch(() => now);
  } else if (platform === "darwin") {
    const line = "__reslope__", said = await run(process.env.SHELL || "/bin/zsh", ["-ilc", `printf '\\n${line}%s\\n' "$(/usr/bin/printenv PATH)"`]).catch(() => "");
    found = said.split("\n").findLast(text => text.startsWith(line))?.slice(line.length) || now;
  }
  return [...new Set(found.split(platform === "win32" ? ";" : delimiter).map(folder => folder.trim().replace(/(?<=[^:])[\\/]+$/, "")).filter(Boolean))];
}

export function thisComputer(program: string, home: string, data: string): Computer {
  const run: Computer["run"] = (file, values, env, patience = 10_000) => new Promise((done, failed) => {
    const child = execFile(file, values, { encoding: "utf8", timeout: patience, windowsHide: true, env: { ...process.env, ...env } }, (error, out) => error ? failed(error) : done(out));
    child.stdin?.end();
  });
  return { platform: process.platform, home, data, program, folders: () => foldersOf(process.platform, run), run };
}

/** An app that runs from its disk image, or from where macOS puts a download, is soon somewhere else. */
export const staysThere = (program: string) => !/^\/Volumes\/|\/AppTranslocation\//.test(program);
