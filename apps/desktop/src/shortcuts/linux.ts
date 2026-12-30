import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, link, lstat, mkdir, readFile, realpath, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";

interface Shortcut {
  key: string;
  title: string;
  png: Uint8Array;
  executable: string;
  desktop: string;
  data: string;
}

const plain = (s: string) => typeof s === "string" && !/[\p{Cc}\p{Cs}\p{Bidi_Control}\u2028\u2029]/u.test(s);
const absolute = (s: string) => plain(s) && isAbsolute(s) && !s.split("/").includes("..");
const value = (s: string) => s.replaceAll("\\", "\\\\");
const launch = (key: string) => "dev.reslope.desktop:/launch/" + key;

function paths({ key, data }: Pick<Shortcut, "key" | "data">) {
  const xdg = process.env.XDG_DATA_HOME;
  const base = xdg && isAbsolute(xdg) ? xdg : join(process.env.HOME || homedir(), ".local/share");
  if (process.platform !== "linux" || typeof key !== "string" || !/^[a-f0-9]{32}$/.test(key) || !absolute(data) || !absolute(base)) return;
  return {
    file: join(base, "applications", `dev.reslope.desktop.shortcut-${key}.desktop`),
    icon: join(data, "shortcut-icons", key + ".png"),
  };
}

// Only the packaged Linux app. Never save a PATH lookup, development Electron or a temporary AppImage mount.
async function installed(path: string) {
  if (!absolute(path)) return;
  try {
    const exe = await realpath(path);
    if (exe !== path && !(path === "/usr/bin/reslope-app" && exe === "/usr/lib/reslope/reslope")) return;
    if (!exe.endsWith("/usr/lib/reslope/reslope") || /[%=]/.test(exe) || exe.includes("/.mount_")) return;
    if (!(await lstat(exe)).isFile()) return;
    await access(exe, constants.X_OK);
    await access(join(dirname(exe), "resources/app.asar"), constants.R_OK);
    return exe;
  } catch { return; }
}

// The caller supplies re-encoded artwork. Check the size, PNG signature, 512×512 IHDR and end before saving.
function artwork(png: Uint8Array) {
  if (!(png instanceof Uint8Array) || png.length < 57 || png.length > 2 * 1024 * 1024) return false;
  const bytes = Buffer.from(png.buffer, png.byteOffset, png.length);
  return bytes.subarray(0, 24).toString("hex") === "89504e470d0a1a0a0000000d494844520000020000000200"
    && bytes.subarray(-12).toString("hex") === "0000000049454e44ae426082";
}

async function directory(folder: string, create: boolean) {
  if (create) await mkdir(folder, { recursive: true, mode: 0o700 });
  const stat = await lstat(folder);
  if (!stat.isDirectory() || stat.uid !== process.getuid!() || stat.mode & 0o002) throw new Error("Unsafe shortcut directory.");
}

// Publish only complete files and never replace a previous entry, including a dangling symlink.
async function publish(file: string, content: string | Uint8Array) {
  const next = file + "." + randomUUID();
  try {
    await writeFile(next, content, { flag: "wx", mode: 0o600 });
    await link(next, file);
  } finally { await unlink(next).catch(() => {}); }
}

/** Install in the user's applications menu. Desktop icons can be disabled or require manual approval. */
export async function createShortcut(input: Shortcut): Promise<"created" | "cancelled" | "unsupported"> {
  const { key, title, png, executable } = input;
  const files = paths(input);
  if (!files || !plain(title) || !title.trim() || title.length > 256 || !artwork(png)) return "unsupported";
  const exe = await installed(executable);
  if (!exe) return "unsupported";
  // Exec has two layers of escaping. Quote one argument, then escape it as a desktop entry value.
  const quoted = value(exe.replace(/["`$\\]/g, "\\$&"));
  const entry = `[Desktop Entry]
Type=Application
Name=${value(title.trim())}
Exec="${quoted}" ${launch(key)}
Icon=${value(files.icon)}
Categories=Office;
`;
  for (const folder of [dirname(files.file), dirname(files.icon)]) await directory(folder, true);
  await publish(files.icon, png);
  try { await publish(files.file, entry); }
  catch (error) {
    await unlink(files.icon);
    throw error;
  }
  return "created";
}

/** A person can already have removed the entry in the desktop environment. Leave replacements alone. */
export async function removeShortcut(input: Pick<Shortcut, "key" | "data">): Promise<void> {
  const files = paths(input);
  if (!files) throw new Error("Invalid shortcut.");
  for (const file of [files.file, files.icon]) {
    try {
      await directory(dirname(file), false);
      const stat = await lstat(file);
      if (!stat.isFile() || stat.uid !== process.getuid!() || stat.size > 2 * 1024 * 1024) throw new Error("Unsafe shortcut file.");
      const bytes = await readFile(file);
      if (file === files.icon ? !artwork(bytes) : !bytes.toString().includes(`" ${launch(input.key)}\nIcon=${value(files.icon)}\n`)) {
        throw new Error("The shortcut has changed.");
      }
      await unlink(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}
