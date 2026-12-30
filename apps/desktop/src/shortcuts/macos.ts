import { execFile } from "node:child_process";
import { link, mkdtemp, realpath, rm, rmdir, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { translatorFor } from "@reslope/contracts/i18n";
import type { OpenDialogOptions, OpenDialogReturnValue } from "electron";
import { scheme } from "../browser-link";

interface Input { key: string; title: string; png: Uint8Array; executable: string; desktop: string; data: string }
type Result = "created" | "cancelled" | "unsupported";
const t = translatorFor("en");

export async function createShortcut(input: Input): Promise<Result> {
  if (process.platform !== "darwin" || !process.versions.electron || input.executable !== process.execPath) return "unsupported";
  const { app, dialog } = await import("electron");
  if (!app.isPackaged || !app.isInApplicationsFolder() || !app.isDefaultProtocolClient(scheme)) return "unsupported";
  return saveShortcut(input, options => dialog.showOpenDialog(options));
}

// A single visible Finder name, leaving room for the number and extension.
function safeRelativePath(title: string) {
  const name = title.normalize().replace(/[/\\:\p{Cc}\p{Bidi_Control}]/gu, "-").replace(/^[.\s]+/u, "").trimEnd();
  let result = "", remaining = 240;
  for (const character of name) {
    remaining -= Buffer.byteLength(character);
    if (remaining < 0) break;
    result += character;
  }
  return result;
}

// The parent re-encodes the picture. Check the PNG signature and IHDR before decoding it.
function validIcon(png: Uint8Array) {
  if (!(png instanceof Uint8Array) || png.length < 33 || png.length > 2 * 1024 * 1024) return false;
  const header = Buffer.from(png.subarray(0, 24));
  return header.toString("hex", 0, 16) === "89504e470d0a1a0a0000000d49484452" &&
    header.readUInt32BE(16) === 512 && header.readUInt32BE(20) === 512;
}

// Only AppKit handles the icon. The program is constant, the trusted PNG travels on stdin,
// and the working directory contains our own file, never an existing shortcut.
const icon = `
  ObjC.import("AppKit")
  const bytes = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile
  const image = $.NSImage.alloc.initWithData(bytes)
  const path = $.NSFileManager.defaultManager.currentDirectoryPath.stringByAppendingPathComponent("shortcut.inetloc")
  if (!image.isValid || !$.NSWorkspace.sharedWorkspace.setIconForFileOptions(image, path, 0)) throw Error("Cannot set icon")
`;

export async function saveShortcut({ key, title, png, desktop }: Input, choose: (options: OpenDialogOptions) => Promise<OpenDialogReturnValue>): Promise<Result> {
  if (typeof key !== "string" || !/^[a-f0-9]{32}$/.test(key) || typeof title !== "string" || !validIcon(png) || !isAbsolute(desktop)) return "unsupported";
  const name = safeRelativePath(title);
  if (!name) return "unsupported";

  const { canceled, filePaths } = await choose({
    defaultPath: desktop, properties: ["openDirectory", "createDirectory", "noResolveAliases"],
    message: t("Choose a folder for the shortcut."), buttonLabel: t("Create shortcut"),
  });
  if (canceled) return "cancelled";
  const [folder] = filePaths;
  if (!folder || !isAbsolute(folder) || (await realpath(folder).catch(() => "")).normalize() !== folder.normalize()) return "unsupported";

  // A generic Internet location uses the registered scheme handler. A .webloc can go to a browser.
  const work = await mkdtemp(join(folder, ".reslope-")), file = join(work, "shortcut.inetloc");
  try {
    await writeFile(file, `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>URL</key><string>${scheme}:/launch/${key}</string></dict></plist>
`, { flag: "wx", mode: 0o600 });
    const task = promisify(execFile)("/usr/bin/osascript", ["-l", "JavaScript", "-e", icon], { cwd: work, timeout: 10000 });
    task.child.stdin?.on("error", () => {}).end(png);
    try { await task; } catch { return "unsupported"; }

    // Publish the complete file atomically. link refuses an existing name, even a dangling symlink.
    for (let n = 1; n <= 999; n++) {
      try {
        await link(file, join(folder, name + (n === 1 ? "" : " " + n) + ".inetloc"));
        return "created";
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
    return "unsupported";
  } finally {
    await rm(file, { force: true });
    await rmdir(work);
  }
}
