/** What the packing and the signing of the app share. release-mac.mjs loads this before it takes the secrets, so nothing here comes from npm. */
import { execFileSync, spawnSync } from "node:child_process";
import { copyFile, mkdir, readFile, symlink } from "node:fs/promises";
import { basename, join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

const run = (command, ...values) => execFileSync(command, values, { stdio: ["ignore", "ignore", "inherit"] });

/** Where the programs and files of a packed app are. */
export const inside = folder => ({
  program: join(folder, { darwin: "Reslope.app/Contents/MacOS/Reslope", win32: "Reslope.exe" }[process.platform] ?? "reslope"),
  resources: join(folder, process.platform === "darwin" ? "Reslope.app/Contents/Resources" : "resources"),
});

/** GitHub's Macs sometimes say that a disk is busy, and take the same command a moment later. Anything else stops here, with what hdiutil has said. */
export async function makeImage(values, { program = "hdiutil", tries = 5, wait = 10_000 } = {}) {
  for (let left = tries; ; await pause(wait)) {
    const { status, stdout, stderr, error } = spawnSync(program, ["create", ...values], { encoding: "utf8" });
    if (status === 0) return;
    const said = (error?.message ?? stdout + stderr).trim();
    if (!--left || !/resource (temporarily unavailable|busy)/i.test(said)) throw Error("hdiutil made no disk image: " + said);
    console.log("The disk is busy. Trying again: " + said);
  }
}

/** Says the name of both files, without its ending. */
export async function forMac(folder, work, out, version) {
  const app = join(folder, "Reslope.app"), name = join(out, `Reslope-${version}-mac-${process.arch}`), image = join(work, "image");
  // Only ditto keeps the links inside the frameworks. What this Mac has noted about each file stays here, and the signature does not need it.
  const bare = ["--norsrc", "--noextattr"];
  run("ditto", "-c", "-k", ...bare, "--keepParent", app, name + ".zip");
  await mkdir(image);
  run("ditto", ...bare, app, join(image, basename(app)));
  // People drag the app onto this.
  await symlink("/Applications", join(image, "Applications"));
  // The window that the Finder opens, see image/draw.mjs.
  for (const name of ["background.tiff", "DS_Store"]) await copyFile(join(import.meta.dirname, "image", name), join(image, "." + name));
  await makeImage(["-ov", "-volname", "Reslope", "-srcfolder", image, "-fs", "APFS", "-format", "ULFO", name + ".dmg"]);
  return name;
}

/** An older app would get the name of this version. */
export async function checkApp(folder, version) {
  const made = await readFile(join(inside(folder).resources, process.platform === "win32" ? "version.json" : "local/version.json"), "utf8").then(JSON.parse, () => null);
  if (made?.release !== version) throw Error(`The packed app ${made ? `has version ${made.release}, not ${version}` : "is not there"}. Run this first: bun run --cwd apps/desktop package${process.platform === "win32" ? ":windows" : ""}`);
}
