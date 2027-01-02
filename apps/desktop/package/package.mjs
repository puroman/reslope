/**
 * Makes the app as people install it, with Electron and the parts of a library inside, for the computer it runs on: apps/desktop/package/dist.
 * The parts have to be there: `bun run --cwd apps/desktop parts`. Only the app for Windows has none, because PostgreSQL and the keeper are not built for it.
 */
import { flipFuses, FuseV1Options as Fuse, FuseVersion } from "@electron/fuses";
import { packager } from "@electron/packager";
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "../build.mjs";
import { check } from "../parts/files.mjs";
import { macIcon } from "./icon.mjs";
import { commandLine } from "./command-line.mjs";
import { inside } from "./mac.mjs";
import { checkSignature, contents, signing } from "./sign.mjs";
import { spelling } from "./spelling.mjs";
import { windowsIcon } from "./windows.mjs";

/** The name of the app for macOS, which never changes: with another one, macOS takes a new version for a different app. No file or folder of a person has it in its name. */
export const identifier = "dev.reslope.desktop";
const desktop = resolve(import.meta.dirname, ".."), root = resolve(desktop, "../.."), dist = join(import.meta.dirname, "dist"), parts = join(desktop, "parts/dist/local");
const { platform, arch } = process, mac = platform === "darwin", windows = platform === "win32";
const json = async path => JSON.parse(await readFile(path, "utf8"));

/** What Electron itself allows in a packed app. A newer Electron with one more of these stops the packing until somebody has decided about it. */
export const fuses = {
  // Nobody can use the app, with its name and its rights, to run other code.
  [Fuse.RunAsNode]: false,
  [Fuse.EnableNodeOptionsEnvironmentVariable]: false,
  [Fuse.EnableNodeCliInspectArguments]: false,
  [Fuse.OnlyLoadAppFromAsar]: true,
  // Electron can check the archive on macOS and Windows, not on Linux.
  [Fuse.EnableEmbeddedAsarIntegrityValidation]: mac || windows,
  // Never off again: an app without it cannot read the cookies.
  [Fuse.EnableCookieEncryption]: true,
  // As Electron has them. The app's own page is a file in the archive, and needs the second.
  [Fuse.LoadBrowserProcessSpecificV8Snapshot]: false,
  [Fuse.GrantFileProtocolExtraPrivileges]: true,
  [Fuse.WasmTrapHandlers]: true,
};

/** With `test`, the app starts through test/app.mjs, which shows nothing on the screen and lets a test look inside. Everything else is the same. */
export async function pack({ test = false } = {}) {
  if (mac && arch !== "arm64") throw Error("There is no app for Macs with an Intel processor");
  if (windows && arch !== "x64") throw Error("The app for Windows is packed on a computer with an x64 processor");
  const { version } = await json(join(root, "package.json")), { productName, devDependencies } = await json(join(desktop, "package.json"));
  const made = windows ? { release: version } : await json(join(parts, "version.json")).catch(() => null);
  if (made?.release !== version) throw Error(`The parts are ${made ? "from " + made.release : "not there"}. Run this first: bun run --cwd apps/desktop parts`);
  const bundled = await build();
  await mkdir(dist, { recursive: true });
  const work = await mkdtemp(join(dist, "work-")), app = join(work, "app"), out = join(dist, test ? "test" : "app");
  const checksums = await json(join(root, "node_modules/electron/checksums.json"));
  let unsigned;
  try {
    await commandLine(join(work, "cli"), root, version);
    if (!mac) await spelling(join(work, "spelling"), devDependencies.electron, checksums);
    await cp(join(desktop, "dist"), join(app, "dist"), { recursive: true });
    if (test) await cp(join(desktop, "test/app.mjs"), join(app, "test/app.mjs"));
    // The name of the data folder comes from productName, as when the app starts from the source.
    await writeFile(join(app, "package.json"), JSON.stringify({ name: "reslope", productName, version, type: "module", main: test ? "test/app.mjs" : "dist/main.js", desktopName: "reslope.desktop" }));
    if (mac) await writeFile(join(work, "icon.icns"), await macIcon(join(desktop, "package/icon/before-26.png")));
    if (windows) {
      await writeFile(join(work, "icon.ico"), await windowsIcon(await readFile(join(root, "public/icon.svg"))));
      await writeFile(join(work, "version.json"), JSON.stringify(made) + "\n");
      // Elsewhere parts/pack.mjs writes the terms.
      const { packageNotices } = await import(pathToFileURL(join(root, "scripts/runtime-notices.mjs")).href), notices = packageNotices(bundled.map(path => join(root, path)));
      await writeFile(join(work, "LICENSES.txt"), [await readFile(join(desktop, "dist/interface/THIRD-PARTY.txt"), "utf8"), ...notices].join("\n\n--------\n\n"));
    }
    await rm(out, { recursive: true, force: true });
    const [folder] = await packager({
      dir: app, out, platform, arch, name: productName, executableName: mac || windows ? productName : "reslope", overwrite: true, quiet: true, prune: false, asar: true,
      electronVersion: devDependencies.electron, download: { checksums },
      appBundleId: identifier, protocols: [{ name: productName, schemes: [identifier] }], appVersion: version, icon: mac || windows ? join(work, mac ? "icon.icns" : "icon.ico") : undefined,
      extraResource: mac ? [parts, join(work, "cli"), join(desktop, "package/icon/Assets.car")] : [...windows ? ["icon.ico", "version.json", "LICENSES.txt"].map(name => join(work, name)) : [parts], join(work, "cli"), join(work, "spelling")],
      // Windows shows these beside a running program.
      win32metadata: { CompanyName: productName, FileDescription: productName },
      // Without it macOS also installs an older app when the list says that it is a newer one.
      // The one for tests has no place in the Dock and does not come to the front (parts/quiet-electron.mts).
      extendInfo: mac ? { CFBundleIconName: "Reslope", ElectronSquirrelPreventDowngrades: true, ...test && { LSUIElement: true } } : undefined,
      osxSign: mac && await signing("-", work),
      // Electron's own terms lie beside the app, and there nobody would keep them.
      afterCopyExtraResources: [async ({ buildPath }) => {
        for (const [from, to] of [["LICENSE", "LICENSE.electron.txt"], ["LICENSES.chromium.html", "LICENSES.chromium.html"]]) await copyFile(join(buildPath, from), join(inside(buildPath).resources, to));
        // Before the packager signs Electron again, because this changes the program.
        await flipFuses(inside(buildPath).program, { version: FuseVersion.V1, strictlyRequireAllFuses: true, ...fuses });
        if (mac) unsigned = contents(join(buildPath, "Reslope.app"));
      }],
    });
    const faults = windows ? [] : check(join(inside(folder).resources, "local"), root);
    if (mac) faults.push(...checkSignature(join(folder, "Reslope.app"), unsigned));
    if (faults.length) throw Error("The app is not as expected (parts/files.mjs, package/sign.mjs):\n" + faults.join("\n"));
    return folder;
  } catch (error) {
    // Nobody should find an app that is not as expected.
    await rm(out, { recursive: true, force: true });
    throw error;
  } finally { await rm(work, { recursive: true, force: true }); }
}

if (import.meta.main) console.log(await pack());
