/** What only the app for Windows needs: its icon and the installer. */
import { execFileSync } from "node:child_process";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";

/** From the corner of a window to a large tile in the Explorer. */
const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];

/** An .ico file is a list of pictures, each with its size and its place in the file. Windows has read PNG in it since Vista. */
export async function windowsIcon(drawing) {
  const pictures = await Promise.all(sizes.map(size => sharp(drawing, { density: 72 * size / 32 }).resize(size).png().toBuffer()));
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let place = head.length;
  for (const [index, picture] of pictures.entries()) {
    const at = 6 + 16 * index;
    // 256 does not fit into the byte, and 0 stands for it.
    head[at] = head[at + 1] = sizes[index] % 256;
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(picture.length, at + 8);
    head.writeUInt32LE(place, at + 12);
    place += picture.length;
  }
  return Buffer.concat([head, ...pictures]);
}

/** NSIS is not in the PATH after its own installation. */
const makensis = () => process.env.MAKENSIS ?? join(process.env["ProgramFiles(x86)"] ?? "", "NSIS/makensis.exe");

export async function forWindows(folder, _work, out, version) {
  let size = 0;
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) if (entry.isFile()) size += (await stat(join(entry.parentPath, entry.name))).size;
  // Windows wants four numbers and nothing else there.
  const values = { VERSION: version, NUMBERS: version.replace(/-.*/, "") + ".0", APP: folder, KILOBYTES: Math.ceil(size / 1024), OUT: join(out, `Reslope-${version}-windows-${process.arch}.exe`) };
  // A warning is a mistake in the script.
  execFileSync(makensis(), ["-V2", "-WX", ...Object.entries(values).map(([name, value]) => `-D${name}=${value}`), join(import.meta.dirname, "windows.nsi")], { stdio: ["ignore", "ignore", "inherit"] });
}
