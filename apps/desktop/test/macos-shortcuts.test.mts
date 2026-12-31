import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, readlink, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { createShortcut, saveShortcut } from "../src/shortcuts/macos.ts";

const mac = { skip: process.platform !== "darwin" };
let folder: string;
beforeEach(async () => { folder = await mkdtemp(join(await realpath(tmpdir()), "reslope-finder-")); });
afterEach(() => rm(folder, { recursive: true, force: true }));

function input() {
  const png = Buffer.alloc(33);
  png.set(Buffer.from("89504e470d0a1a0a0000000d494844520000020000000200", "hex"));
  return { key: "a".repeat(32), title: "Reslope", png, executable: process.execPath, desktop: folder, data: folder };
}

const selected = async () => ({ canceled: false, filePaths: [folder] });

it("declines creation outside installed Electron and writes nothing on cancel", async () => {
  assert.equal(await createShortcut(input()), "unsupported");
  assert.equal(await saveShortcut(input(), async options => {
    assert.equal(options.defaultPath, folder);
    assert.ok(options.properties?.includes("openDirectory"));
    assert.ok(options.properties?.includes("noResolveAliases"));
    return { canceled: true, filePaths: [folder] };
  }), "cancelled");
  assert.deepEqual(await readdir(folder), []);
});

it("refuses malformed keys and artwork before asking for a location", async () => {
  const wrongSize = input().png;
  wrongSize.writeUInt32BE(4096, 16);
  for (const change of [{ key: "A".repeat(32) }, { key: "a".repeat(32) + "?x=1" }, { key: "<key>" }, { title: ".." },
    { png: Buffer.from("hello") }, { png: wrongSize }, { png: Buffer.alloc(33) }, { png: Buffer.alloc(3 * 1024 * 1024) }]) {
    assert.equal(await saveShortcut({ ...input(), ...change }, async () => assert.fail("unexpected picker")), "unsupported");
  }
});

it("refuses a linked directory or parent and tidies up after an undecodable image", mac, async () => {
  await mkdir(join(folder, "real"));
  await symlink(folder, join(folder, "link"));
  for (const path of [join(folder, "link"), join(folder, "link/real"), "relative"]) {
    assert.equal(await saveShortcut(input(), async () => ({ canceled: false, filePaths: [path] })), "unsupported");
  }
  assert.equal(await saveShortcut(input(), selected), "unsupported");
  assert.deepEqual((await readdir(folder)).sort(), ["link", "real"]);
});

// Installed Mac hand test: cancel once, then save two private artifacts, one with a custom name and icon.
// Double-click each cold and warm. Check the correct current reader after a rename, move and update.
// Repeat signed out, as another account, offline and after access is removed. No private preview should leak.
// Drag one file to the files side of the Dock, try it, remove it, then trash the file.
// The other shortcut, both artifacts, their pins and sharing must remain unchanged.
it("creates two Finder Internet locations with independent keys and custom icons without replacing files or links", mac, async () => {
  const run = (file: string, ...args: string[]) => execFileSync("/usr/bin/" + file, args, { encoding: "utf8" }).trim();
  const picture = join(folder, "icon.png");
  run("sips", "-z", "512", "512", join(import.meta.dirname, "../../../public/icon.png"), "--out", picture);
  const png = await readFile(picture);
  const existing = join(folder, "Reslope.inetloc"), linked = join(folder, "Reslope 2.inetloc");
  await writeFile(existing, "keep");
  await symlink(existing, linked);
  const dangling = join(folder, "Reslope 3.inetloc");
  await symlink("missing", dangling);
  const title = "Budget: Q1/Q2 & '旅行' $(date)";
  const entries = [["Reslope", "Reslope 4", "a"], [title, "Budget- Q1-Q2 & '旅行' $(date)", "b"]];
  for (const [label, name, letter] of entries) {
    const key = letter.repeat(32);
    assert.equal(await saveShortcut({ ...input(), desktop: join(folder, "other"), title: label, key, png }, selected), "created");
    const file = join(folder, name + ".inetloc");
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.deepEqual(JSON.parse(run("plutil", "-convert", "json", "-o", "-", file)), { URL: "dev.reslope.desktop:/launch/" + key });
    assert.ok(run("xattr", file).split("\n").includes("com.apple.ResourceFork"));
    const finder = Buffer.from(run("xattr", "-px", "com.apple.FinderInfo", file).replace(/\s/g, ""), "hex");
    assert.ok(finder.readUInt16BE(8) & 0x0400); // kHasCustomIcon
    assert.equal(run("osascript", "-l", "JavaScript", "-e",
      'ObjC.import("AppKit"); function run([file]) { return ObjC.unwrap($.NSWorkspace.sharedWorkspace.typeOfFileError(file, null)) }', file),
      "com.apple.generic-internet-location");
  }
  assert.equal(await readFile(existing, "utf8"), "keep");
  assert.equal(await realpath(linked), existing);
  assert.equal(await readlink(dangling), "missing");
  assert.equal((await readdir(folder)).length, 6);
});
