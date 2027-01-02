/** Opens what installers.mjs has made and compares it with the app inside: `bun run --cwd apps/desktop installers` does both. Nothing is installed. */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, readlinkSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, it } from "node:test";
import sharp from "sharp";
import { linuxHome } from "./installers.mjs";
import { checkApp, inside } from "./mac.mjs";
import { developerIn, refused, withKeychain } from "./release-mac.mjs";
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
    for (const file of ["background.tiff", "DS_Store"]) assert.deepEqual(readFileSync(join(image, "." + file)), readFileSync(join(import.meta.dirname, "image", file)));
    assert.deepEqual(checkSignature(join(image, "Reslope.app"), made), []);
  } finally { run("hdiutil", "detach", "-quiet", image); }
  // No developer has signed them, so the check of a release must not let them through.
  for (const path of [join(work, "zip/Reslope.app"), join(files, name + ".dmg")]) assert.match(refused(path) ?? "", /^Gatekeeper: rejected/);
});

// It changes the list of keychains for a moment, so never on the computer of a person.
it("has the certificate in a keychain only while it signs, and takes none that is not from Apple", { skip: !mac || !process.env.GITHUB_ACTIONS }, async () => {
  const at = (name: string) => join(work, name), program = at("program"), keychains = () => run("security", "list-keychains", "-d", "user"), before = keychains();
  writeFileSync(at("request"), "[req]\nprompt = no\ndistinguished_name = name\nx509_extensions = use\n[name]\nCN = Developer ID Application: Nobody (AAAAAAAAAA)\n[use]\nkeyUsage = critical, digitalSignature\nextendedKeyUsage = critical, codeSigning\n");
  run("/usr/bin/openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-config", at("request"), "-keyout", at("key"), "-out", at("certificate"));
  run("/usr/bin/openssl", "pkcs12", "-export", "-inkey", at("key"), "-in", at("certificate"), "-passout", "pass:one", "-out", at("both"));
  const both = readFileSync(at("both"), "base64"), used: string[] = [];
  copyFileSync(join(inside(app).resources, "local/bin/keeper"), program);
  await withKeychain(both, "one", async (keychain: string) => {
    used.push(keychain);
    assert.throws(() => developerIn(keychain), /^Error: DESKTOP_CERT_P12 has no valid certificates/);
    const [, identity] = run("security", "find-identity", "-p", "codesigning", keychain).match(/\) ([\dA-F]{40}) "Developer ID Application: Nobody/)!;
    run("codesign", "--sign", identity, "--keychain", keychain, "--force", "--timestamp=none", program);
  });
  assert.match(spawnSync("codesign", ["-dvv", program], { encoding: "utf8" }).stderr, /^Authority=Developer ID Application: Nobody \(AAAAAAAAAA\)$/m);
  await assert.rejects(withKeychain(both, "two", async (keychain: string) => { used.push(keychain); }), /^Error: security import: /);
  assert.equal(used.length, 1);
  assert.ok(!existsSync(used[0]));
  assert.equal(keychains(), before);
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
  assert.match(readFileSync(profile, "utf8"), /^# .* Changes of your own go in \/etc\/apparmor\.d\/local\/reslope\.\n/);
  // The script of the package with a system of its own: whether AppArmor can read the profile, whether it is on and loads it, and whether the kernel asks for one.
  const system = join(work, "system"), etc = join(system, "etc"), asks = join(system, "asks"), command = join(system, "reslope"), script = readFileSync(join(tree, "DEBIAN/postinst"), "utf8");
  mkdirSync(etc, { recursive: true });
  const install = (reads: boolean, needs: boolean, loads?: boolean) => {
    writeFileSync(join(system, "apparmor_parser"), `#!/bin/sh\n[ "$1" = --replace ] && exit ${loads ? 0 : 1}\n${reads ? "exit 0" : "echo syntax error >&2; exit 1"}\n`, { mode: 0o755 });
    writeFileSync(join(system, "aa-enabled"), `#!/bin/sh\nexit ${loads === undefined ? 1 : 0}\n`, { mode: 0o755 });
    writeFileSync(asks, needs ? "1\n" : "0\n");
    rmSync(join(etc, "reslope"), { force: true });
    const own = script.replaceAll(linuxHome, home).replaceAll("/etc/apparmor.d", etc).replaceAll("/usr/bin/reslope", command).replaceAll("/proc/sys/kernel/apparmor_restrict_unprivileged_userns", asks);
    const { status, stderr } = spawnSync("sh", ["-c", own, "postinst", "configure"], { encoding: "utf8", env: { PATH: system + ":/usr/bin:/bin" } });
    return [status, existsSync(join(etc, "reslope")), stderr.split(".")[0]];
  };
  assert.deepEqual(install(true, true), [0, true, ""]);
  assert.deepEqual(install(true, true, true), [0, true, ""]);
  const warning = "Reslope may not start, because its AppArmor profile could not be loaded";
  assert.deepEqual(install(true, true, false), [0, true, warning]);
  assert.deepEqual(install(true, false, false), [0, true, ""]);
  assert.deepEqual(install(false, true), [0, false, warning]);
  assert.deepEqual(install(false, false), [0, false, ""]);
  // The command for everybody: made once, removed with the package, and never in the place of another one.
  const leads = "../lib/reslope/resources/cli/bin/reslope", leave = () => run("sh", "-c", readFileSync(join(tree, "DEBIAN/prerm"), "utf8").replaceAll("/usr/bin/reslope", command).replaceAll("/etc/apparmor.d", etc), "prerm", "remove");
  assert.equal(readlinkSync(command), leads);
  assert.ok(existsSync(join(tree, "usr/bin", leads)));
  leave();
  assert.throws(() => readlinkSync(command), /ENOENT/);
  writeFileSync(command, "mine");
  install(true, false);
  leave();
  assert.equal(readFileSync(command, "utf8"), "mine");
  rmSync(profile);
  run("diff", "--recursive", "--no-dereference", app, home);
  const programs = (folder: string) => execFileSync("find", [".", "-type", "f", "-perm", "-100"], { cwd: folder, encoding: "utf8" }).split("\n").sort();
  assert.deepEqual(programs(home), programs(app));
  assert.ok(programs(home).includes("./reslope"));
  assert.deepEqual(readdirSync(join(tree, "usr/bin")), ["reslope-app"]);
  assert.equal(realpathSync(join(tree, "usr/bin/reslope-app")), join(home, "reslope"));
  const entry = readFileSync(join(share, "applications/reslope.desktop"), "utf8");
  for (const line of ["Name=Reslope", "Exec=reslope-app %u", "Icon=reslope", "MimeType=x-scheme-handler/dev.reslope.desktop;"]) assert.ok(entry.split("\n").includes(line), line);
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
