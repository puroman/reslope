/** Opens what installers.mjs has made and compares it with the app inside: `bun run --cwd apps/desktop installers` does both. Nothing is installed. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, it } from "node:test";
import sharp from "sharp";
import { checkApp, linuxHome } from "./installers.mjs";
import { inside } from "./package.mjs";
import { checkSignature, contents } from "./sign.mjs";

const mac = process.platform === "darwin", root = resolve(import.meta.dirname, "../../.."), { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const app = join(import.meta.dirname, "dist/app", `Reslope-${process.platform}-${process.arch}`), files = join(import.meta.dirname, "dist/installers");
const work = realpathSync(mkdtempSync(join(tmpdir(), "reslope-")));
const run = (command: string, ...values: string[]) => execFileSync(command, values, { encoding: "utf8" });
after(() => rmSync(work, { recursive: true, force: true }));

it("takes only an app of this version", async () => {
  const old = join(work, "old"), local = join(inside(old).resources, "local");
  await assert.rejects(checkApp(old, "9.9.9"), /^Error: The packed app is not there\. Run this first: /);
  mkdirSync(local, { recursive: true });
  writeFileSync(join(local, "version.json"), `{ "release": "0.3.9" }`);
  await assert.rejects(checkApp(old, "9.9.9"), /^Error: The packed app has version 0\.3\.9, not 9\.9\.9\. Run this first: /);
  await checkApp(old, "0.3.9");
});

it("has a disk image and a ZIP with the signed app as it was made", { skip: !mac }, () => {
  const name = `Reslope-${version}-mac-${process.arch}`, made = contents(join(app, "Reslope.app"));
  assert.deepEqual(readdirSync(files).sort(), [name + ".dmg", name + ".zip"]);
  run("ditto", "-x", "-k", join(files, name + ".zip"), join(work, "zip"));
  assert.deepEqual(readdirSync(join(work, "zip")), ["Reslope.app"]);
  assert.doesNotMatch(run("zipinfo", "-1", join(files, name + ".zip")), /__MACOSX|\/\._/);
  assert.deepEqual(checkSignature(join(work, "zip/Reslope.app"), made), []);
  const image = join(work, "image");
  mkdirSync(image);
  // Without a window or a sign on the desktop.
  run("hdiutil", "attach", "-quiet", "-nobrowse", "-readonly", "-mountpoint", image, join(files, name + ".dmg"));
  try {
    assert.deepEqual(readdirSync(image).filter(entry => !entry.startsWith(".")).sort(), ["Applications", "Reslope.app"]);
    assert.equal(readlinkSync(join(image, "Applications")), "/Applications");
    assert.deepEqual(checkSignature(join(image, "Reslope.app"), made), []);
  } finally { run("hdiutil", "detach", "-quiet", image); }
});

it("has a package with the app, its icon and its place in the menu", { skip: mac }, async () => {
  const processor = { x64: "amd64", arm64: "arm64" }[process.arch as "x64" | "arm64"], name = `reslope_${version}_${processor}.deb`, file = join(files, name), tree = join(work, "tree");
  assert.deepEqual(readdirSync(files), [name]);
  assert.equal(run("dpkg-deb", "--field", file, "Package", "Version", "Architecture"), `Package: reslope\nVersion: ${version}\nArchitecture: ${processor}\n`);
  for (const line of run("dpkg-deb", "--contents", file).trimEnd().split("\n")) {
    const [mode, owner] = line.split(/\s+/);
    assert.equal(owner, "root/root", line);
    // Links have all rights by nature.
    if (!mode.startsWith("l")) assert.match(mode, line.endsWith("/chrome-sandbox") ? /^-rwsr-xr-x$/ : /^(drwxr-xr-x|-rwxr-xr-x|-rw-r--r--)$/, line);
  }
  run("dpkg-deb", "--raw-extract", file, tree);
  const home = join(tree, linuxHome), share = join(tree, "usr/share"), profile = join(home, "resources/apparmor-profile");
  assert.match(readFileSync(profile, "utf8"), /^profile reslope \/usr\/lib\/reslope\/reslope flags=\(unconfined\) \{\n {2}userns,$/m);
  rmSync(profile);
  run("diff", "--recursive", "--no-dereference", app, home);
  const programs = (folder: string) => execFileSync("find", [".", "-type", "f", "-perm", "-100"], { cwd: folder, encoding: "utf8" }).split("\n").sort();
  assert.deepEqual(programs(home), programs(app));
  assert.ok(programs(home).includes("./reslope"));
  assert.equal(realpathSync(join(tree, "usr/bin/reslope")), join(home, "reslope"));
  const entry = readFileSync(join(share, "applications/reslope.desktop"), "utf8");
  for (const line of ["Name=Reslope", "Exec=reslope", "Icon=reslope"]) assert.ok(entry.split("\n").includes(line), line);
  const icons = join(share, "icons/hicolor");
  for (const folder of readdirSync(icons).filter(folder => folder !== "scalable")) {
    const { width, height } = await sharp(join(icons, folder, "apps/reslope.png")).metadata();
    assert.equal(`${width}x${height}`, folder);
  }
  assert.deepEqual(readFileSync(join(icons, "scalable/apps/reslope.svg")), readFileSync(join(root, "public/icon.svg")));
  assert.deepEqual(readFileSync(join(share, "doc/reslope/copyright")), readFileSync(join(root, "LICENSE")));
  for (const script of ["postinst", "prerm"]) {
    assert.ok(lstatSync(join(tree, "DEBIAN", script)).mode & 0o100, script);
    run("sh", "-n", join(tree, "DEBIAN", script));
  }
  assert.ok(!existsSync(join(tree, "etc")));
});
