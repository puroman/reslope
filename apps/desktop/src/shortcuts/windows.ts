import { constants } from "node:fs";
import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import { win32 } from "node:path";

interface Input { key: string; title: string; png: Uint8Array; executable: string; desktop: string; data: string }

const reserved = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i;
const forbidden = /[<>:"/\\|?*\p{Cc}\p{Cs}\p{Bidi_Control}]/u;

// A label is never a path. Windows also reserves device names with extensions.
export function desktopName(title: string, number: number) {
  const name = title.normalize("NFC").slice(0, 180).replace(new RegExp(forbidden, "gu"), "-")
    .trim().replace(/(?:\.lnk|[. ])+$/i, "");
  return (name && !reserved.test(name) ? name : "Reslope") + (number > 1 ? " (" + number + ")" : "") + ".lnk";
}

// Use plain drive paths only. Shell Links can expand environment variables.
function localPath(path: string) {
  return /^[a-z]:\\/i.test(path) && path.length < 260 && !path.includes("%") &&
    path.slice(3).split("\\").every(part => part && !forbidden.test(part) && !reserved.test(part) && !/[. ]$/.test(part));
}

export function linkDetails({ key, executable, desktop, data }: Input) {
  if (typeof key !== "string" || !/^[a-f0-9]{32}$/.test(key) || !/\.exe$/i.test(executable) || ![executable, desktop, data].every(localPath)) return null;
  const icon = win32.join(data, "shortcut-" + key, "icon.ico");
  if (icon.length >= 260) return null;
  return { target: executable, args: "dev.reslope.desktop:/launch/" + key, icon, iconIndex: 0 };
}

/** One PNG in an ICO directory. Zero width and height denote 256 pixels. */
export function iconFile(png: Buffer) {
  const header = Buffer.alloc(22);
  header.writeUInt16LE(1, 2); // Icon
  header.writeUInt16LE(1, 4); // One entry
  header.writeUInt16LE(1, 10); // One plane
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(png.length, 14);
  header.writeUInt32LE(header.length, 18);
  return Buffer.concat([header, png]);
}

export async function createShortcut(input: Input): Promise<"created" | "cancelled" | "unsupported"> {
  if (process.platform !== "win32" || !process.versions.electron) return "unsupported";
  const { app, nativeImage, shell } = await import("electron");
  if (!app.isPackaged || input.executable !== process.execPath ||
      input.desktop !== app.getPath("desktop") || input.data !== app.getPath("userData")) return "unsupported";

  const details = linkDetails(input);
  const { png } = input;
  if (!details || typeof input.title !== "string" || !(png instanceof Uint8Array) || png.length < 24 || png.length > 4 * 1024 * 1024) return "unsupported";
  const bytes = Buffer.from(png);
  if (bytes.toString("hex", 0, 16) !== "89504e470d0a1a0a0000000d49484452" ||
      bytes.readUInt32BE(16) !== 512 || bytes.readUInt32BE(20) !== 512) return "unsupported";
  const image = nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) return "unsupported";
  const icon = iconFile(image.resize({ width: 256, height: 256 }).toPNG());

  // Electron's "create" can overwrite a link. Stage in a fresh private folder,
  // then copy exclusively, even if two shortcuts get the same default label.
  const folder = win32.dirname(details.icon), staged = win32.join(folder, "link.lnk");
  await mkdir(folder);
  try {
    await writeFile(details.icon, icon, { flag: "wx" });
    if (!shell.writeShortcutLink(staged, "create", details)) throw new Error("Windows could not create the shortcut.");
    for (let number = 1; number <= 100; number++) {
      const path = win32.join(input.desktop, desktopName(input.title, number));
      if (path.length >= 260) break;
      try {
        await copyFile(staged, path, constants.COPYFILE_EXCL);
        return "created";
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
    throw new Error("No available shortcut name.");
  } catch (error) {
    await rm(folder, { recursive: true, force: true });
    throw error;
  } finally {
    await rm(staged, { force: true }).catch(() => {});
  }
}
