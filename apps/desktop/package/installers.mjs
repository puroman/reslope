/**
 * Makes what people download from the app that package.mjs has made: a disk image and a ZIP for macOS, a .deb for Debian and Ubuntu. They are in apps/desktop/package/dist/installers.
 * Only tools of the system do that: hdiutil and ditto, or dpkg-deb.
 */
import { execFileSync } from "node:child_process";
import { chmod, cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import sharp from "sharp";
import { inside } from "./package.mjs";

const root = resolve(import.meta.dirname, "../../.."), dist = join(import.meta.dirname, "dist"), mac = process.platform === "darwin";
const run = (command, ...values) => execFileSync(command, values, { stdio: ["ignore", "ignore", "inherit"] });
export const linuxHome = "/usr/lib/reslope";

/** The name that Debian has for the processor. */
const processor = { x64: "amd64", arm64: "arm64" }[process.arch];
/** What Chromium and Electron load from the system. Newer releases keep these names for packages that they have renamed. */
const depends = ["libc6 (>= 2.34)", "libstdc++6", "libgtk-3-0", "libnss3", "libnspr4", "libcups2", "libgbm1", "libasound2t64 | libasound2", "libatspi2.0-0", "libatk-bridge2.0-0", "libxkbcommon0", "libxcomposite1", "libxdamage1", "libxfixes3",
  "libxrandr2", "libudev1", "libdrm2", "libxcb-dri3-0", "libsecret-1-0", "libnotify4", "xdg-utils"];
const control = (version, size) => `Package: reslope
Version: ${version}
Architecture: ${processor}
Maintainer: puroman <puroman@users.noreply.github.com>
Installed-Size: ${size}
Depends: ${depends.join(", ")}
Section: web
Priority: optional
Homepage: https://reslope.dev
Description: Pages, documents and small tools by people and AI agents
 One window for your Reslope servers, and a library on this computer that
 works without a server and without internet.
`;
/** StartupWMClass is the name that X11 has for the window, and the name of the file is the one that Wayland has. */
const entry = `[Desktop Entry]
Type=Application
Name=Reslope
Comment=Pages, documents and small tools by people and AI agents
Exec=reslope-app
Icon=reslope
StartupWMClass=reslope
Categories=Office;
`;
/** Newer releases of Ubuntu let only programs with a profile open the namespaces of Chromium's sandbox. This one allows that and restricts nothing. */
const profile = `# The next version of the package replaces this file. Changes of your own go in /etc/apparmor.d/local/reslope.
abi <abi/4.0>,
include <tunables/global>

profile reslope ${linuxHome}/reslope flags=(unconfined) {
  userns,
  include if exists <local/reslope>
}
`;
// An older AppArmor cannot read the profile, and does not need it. A newer one cannot when the person's own additions have a mistake, and then the app may not start.
const installed = `#!/bin/sh
set -e
from=${linuxHome}/resources/apparmor-profile
if [ "$1" = configure ] && [ -d /etc/apparmor.d ]; then
  if apparmor_parser --skip-kernel-load --skip-cache "$from" >/dev/null 2>&1; then
    cp "$from" /etc/apparmor.d/reslope
    if aa-enabled --quiet 2>/dev/null; then apparmor_parser --replace --write-cache --skip-read-cache /etc/apparmor.d/reslope; fi
  elif [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" = 1 ]; then
    echo "Reslope may not start, because its AppArmor profile could not be loaded. If you have changed /etc/apparmor.d/local/reslope, correct it and install the package again." >&2
  fi
fi
`;
const removed = `#!/bin/sh
set -e
if [ "$1" = remove ] && [ -e /etc/apparmor.d/reslope ]; then
  if aa-enabled --quiet 2>/dev/null; then apparmor_parser --remove /etc/apparmor.d/reslope || true; fi
  rm -f /etc/apparmor.d/reslope
fi
`;

async function deb(folder, work, out, version) {
  const tree = join(work, "tree"), home = join(tree, linuxHome), share = join(tree, "usr/share");
  const write = async (path, text, mode = 0o644) => {
    await mkdir(resolve(path, ".."), { recursive: true });
    await writeFile(path, text);
    await chmod(path, mode);
  };
  await cp(folder, home, { recursive: true, verbatimSymlinks: true });
  await write(join(home, "resources/apparmor-profile"), profile);
  await mkdir(join(tree, "usr/bin"), { recursive: true });
  // The name without "-app" is for the command line, which people have as `reslope` already.
  await symlink("../lib/reslope/reslope", join(tree, "usr/bin/reslope-app"));
  await write(join(share, "applications/reslope.desktop"), entry);
  await write(join(share, "doc/reslope/copyright"), await readFile(join(root, "LICENSE")));
  const drawing = await readFile(join(root, "public/icon.svg"));
  await write(join(share, "icons/hicolor/scalable/apps/reslope.svg"), drawing);
  for (const size of [16, 24, 32, 48, 64, 128, 256, 512]) {
    await write(join(share, `icons/hicolor/${size}x${size}/apps/reslope.png`), await sharp(drawing, { density: 72 * size / 32 }).resize(size).png().toBuffer());
  }
  // Everybody can read the app, and only the administrator can change it, whatever this computer gives new files.
  run("chmod", "-R", "u+rwX,go+rX,go-w", tree);
  // Chromium's second sandbox, for a system without the namespaces.
  await chmod(join(home, "chrome-sandbox"), 0o4755);
  const size = execFileSync("du", ["-sk", tree], { encoding: "utf8" }).split("\t")[0];
  await write(join(tree, "DEBIAN/control"), control(version, size));
  await write(join(tree, "DEBIAN/postinst"), installed, 0o755);
  await write(join(tree, "DEBIAN/prerm"), removed, 0o755);
  // Every release since Debian 11 and Ubuntu 22.04 can open xz.
  run("dpkg-deb", "--root-owner-group", "-Zxz", "--build", tree, join(out, `reslope_${version}_${processor}.deb`));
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
  run("hdiutil", "create", "-quiet", "-volname", "Reslope", "-srcfolder", image, "-fs", "APFS", "-format", "ULFO", name + ".dmg");
  return name;
}

/** An older app would get the name of this version. */
export async function checkApp(folder, version) {
  const made = await readFile(join(inside(folder).resources, "local/version.json"), "utf8").then(JSON.parse, () => null);
  if (made?.release !== version) throw Error(`The packed app ${made ? `has version ${made.release}, not ${version}` : "is not there"}. Run this first: bun run --cwd apps/desktop package`);
}

export async function installers() {
  const { version } = JSON.parse(await readFile(join(root, "package.json"), "utf8")), out = join(dist, "installers");
  const folder = join(dist, "app", `Reslope-${process.platform}-${process.arch}`);
  await rm(out, { recursive: true, force: true });
  await checkApp(folder, version);
  await mkdir(out, { recursive: true });
  const work = await mkdtemp(join(dist, "work-"));
  try {
    await (mac ? forMac : deb)(folder, work, out, version);
  } catch (error) {
    await rm(out, { recursive: true, force: true });
    throw error;
  } finally { await rm(work, { recursive: true, force: true }); }
  return out;
}

if (import.meta.main) console.log(await installers());
