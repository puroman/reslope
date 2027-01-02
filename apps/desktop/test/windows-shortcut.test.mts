import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, cp, mkdir, mkdtemp, readFile, realpath, rename, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, win32 } from "node:path";
import { it } from "node:test";
import { createShortcut, desktopName, iconFile, linkDetails } from "../src/shortcuts/windows.ts";
import { remove } from "../package/remove.mts";

const input = {
  key: "0123456789abcdef".repeat(2), title: "東京 ✨ & Alex's plan", png: new Uint8Array(),
  executable: "C:\\Program Files\\Reslope\\Reslope.exe", desktop: "D:\\My Desktop", data: "C:\\Users\\A B\\AppData\\Roaming\\Reslope",
};

it("does nothing outside packaged Windows Electron", async () => {
  assert.equal(await createShortcut(input), "unsupported");
});

it("keeps the title out of the target, argument and icon path", () => {
  const details = linkDetails(input);
  assert.deepEqual(details, {
    target: input.executable, args: "dev.reslope.desktop:/launch/" + input.key,
    icon: win32.join(input.data, "shortcut-" + input.key, "icon.ico"), iconIndex: 0,
  });
  assert.deepEqual(linkDetails({ ...input, title: '" --flag & calc.exe' }), details);
  for (const key of ["", "a".repeat(31), input.key + "1", input.key.toUpperCase(), input.key + "\n", "../a", input.key + " --flag"])
    assert.equal(linkDetails({ ...input, key }), null);
});

it("rejects relative paths, shares, devices, alternate streams and ambiguous Shell paths", () => {
  for (const path of ["", "\\root", "C:dir", "\\\\server\\share", "\\\\?\\C:\\x", "C:\\..\\x", "C:\\a.\\x", "C:\\a:b", "C:\\%TEMP%", "C:\\nul", "C:\\bad\0", "C:\\" + "a".repeat(259)])
    for (const field of ["data", "desktop", "executable"]) assert.equal(linkDetails({ ...input, [field]: path }), null, field + " " + path);
  assert.equal(linkDetails({ ...input, executable: "C:\\Reslope.cmd" }), null);
  assert.equal(linkDetails({ ...input, data: "C:\\" + "a".repeat(220) }), null);
});

it("turns a label into one Windows filename and preserves Unicode and collision suffixes", () => {
  assert.equal(desktopName(input.title, 1), input.title + ".lnk");
  assert.equal(desktopName("Reslope", 2), "Reslope (2).lnk");
  for (const title of ["", "   ...", "NUL", "CoN .txt", "LPT²", "com9.exe", "aux.lnk", "CONOUT$"]) assert.equal(desktopName(title, 1), "Reslope.lnk");
  for (const title of ["../../Startup\\bad", "C:<>:\"/\\|?*\n\0\u202e.exe", "x.lnk.LNK", "🎨".repeat(200)]) {
    const file = desktopName(title, 1);
    assert.equal(win32.basename(file), file);
    assert.doesNotMatch(file, /[<>:"/\\|?*\p{Cc}\p{Cs}\p{Bidi_Control}]|[. ]\.lnk$|\.lnk\.lnk$/iu);
    assert.ok(file.length <= 255 && file.endsWith(".lnk"));
  }
});

it("embeds the full 256px PNG in a 32-bit ICO entry", async () => {
  const png = await readFile(join(import.meta.dirname, "../../../public/icon.png"));
  const ico = iconFile(png);
  assert.equal(ico.subarray(0, 14).toString("hex"), "0000010001000000000001002000");
  assert.equal(ico.readUInt32LE(14), png.length);
  assert.equal(ico.readUInt32LE(18), 22);
  assert.deepEqual(ico.subarray(22), png);
});

// Bun's own rm gave up at once, and a release stopped because the app of the last link was still ending.
it("waits for a folder that something still holds, and not for ever", { skip: process.platform === "win32" || process.getuid?.() === 0 }, async () => {
  const held = await mkdtemp(join(tmpdir(), "reslope-")), inner = join(held, "inner");
  await mkdir(inner);
  await writeFile(join(inner, "file"), "");
  await chmod(inner, 0o500);
  await assert.rejects(remove(held, 0), /EACCES|EPERM|ENOTEMPTY/);
  const removed = remove(held);
  setTimeout(() => chmod(inner, 0o700), 300);
  await removed;
  await assert.rejects(readFile(join(inner, "file")), /ENOENT/);
});

// On Windows, set RESLOPE_WINDOWS_ELECTRON to an existing stock Electron distribution's electron.exe.
// Run bun test --timeout 60000 ./apps/desktop/test/windows-shortcut.test.mts. No installer or real Desktop.
const electron = process.env.RESLOPE_WINDOWS_ELECTRON;
it("writes, reads and launches two real Windows Shell Links", { skip: process.platform !== "win32" || !electron }, async () => {
  assert.ok(electron && win32.isAbsolute(electron) && win32.basename(electron).toLowerCase() === "electron.exe");
  // The folder for temporary files can have a short name like RUNNER~1, and Windows answers with the long one.
  const root = await realpath(await mkdtemp(join(tmpdir(), "Reslope shortcuts ")));
  try {
    const dist = join(root, "app"), app = join(dist, "resources", "app"), exe = join(dist, "Reslope Test.exe");
    await cp(dirname(electron), dist, { recursive: true });
    await rename(join(dist, "electron.exe"), exe);
    await mkdir(app);
    await writeFile(join(app, "package.json"), JSON.stringify({ name: "reslope-shortcut-test", main: "main.mjs" }));
    // @ts-expect-error The types of Bun are not here
    const built = await Bun.build({ entrypoints: [join(import.meta.dirname, "windows-shortcut.fixture.mts")], target: "node", format: "esm", external: ["electron"] });
    await writeFile(join(app, "main.mjs"), await built.outputs[0].text());
    execFileSync(exe, ["--prepare-links"], { timeout: 40000, stdio: "inherit" });
    assert.equal(await readFile(join(root, "result"), "utf8"), "passed");
  } finally {
    await remove(root);
  }
});
