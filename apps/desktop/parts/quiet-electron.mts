import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import electron from "electron";

/**
 * The Electron that the tests start. macOS gives each start of the usual one a place in the Dock and brings it in front of what the person at this computer does.
 * It reads that from the app's Info.plist before any code of ours runs, so here it gets a copy that says otherwise. On APFS the copy takes no space. Linux needs none.
 */
export function quietElectron(): string {
  // The package's types describe the module inside the app. Outside it, the export is the program's path.
  const usual = String(electron);
  if (process.platform !== "darwin") return usual;
  const app = resolve(usual, "../../.."), dist = resolve(app, ".."), version = execFileSync("plutil", ["-extract", "CFBundleVersion", "raw", join(app, "Contents/Info.plist")], { encoding: "utf8" }).trim();
  const quiet = join(dist, "..", "quiet-" + version, "Electron.app"), program = join(quiet, "Contents/MacOS/Electron");
  if (existsSync(program)) return program;
  // Two suites can come here at the same moment, so it gets its name when it is whole.
  const work = mkdtempSync(join(dist, "..", "quiet-work-"));
  try {
    execFileSync("cp", ["-Rc", app, join(work, "Electron.app")]);
    execFileSync("plutil", ["-replace", "LSUIElement", "-bool", "true", join(work, "Electron.app/Contents/Info.plist")]);
    try { renameSync(work, join(quiet, "..")); } catch (error) { if (!existsSync(program)) throw error; }
    return program;
  } finally { rmSync(work, { recursive: true, force: true }); }
}
