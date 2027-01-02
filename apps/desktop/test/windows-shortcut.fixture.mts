// Main process of the temporary Windows app. Each link starts another copy that
// reports its real command line. No browser, network, server or account is used.
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { app, nativeImage, shell } from "electron";
import { createShortcut } from "../src/shortcuts/windows.ts";

const executable = process.execPath, root = dirname(dirname(executable));
const desktop = join(root, "Test Desktop"), data = join(root, "Profile " + process.pid);
mkdirSync(data);
mkdirSync(desktop, { recursive: true });
app.setPath("userData", data);
app.setPath("desktop", desktop);

/** Another program, such as a virus scanner, can hold a new file for a moment. */
async function readWhenFree(path: string) {
  for (let n = 0; ; n++) {
    try { return shell.readShortcutLink(path); } catch (error) {
      if (n === 50) throw new Error(path + " cannot be read after " + n + " tries", { cause: error });
      if (!n) console.log("The link cannot be read yet");
      await pause(100);
    }
  }
}

async function run() {
  assert.ok(app.isPackaged);
  const receipt = join(root, "received");
  if (!process.argv.includes("--prepare-links")) {
    await writeFile(receipt + ".tmp", JSON.stringify(process.argv.slice(1)));
    await rename(receipt + ".tmp", receipt);
    return;
  }

  const title = "今日 & Plan", original = join(desktop, title + ".lnk");
  await writeFile(original, "existing");
  const png = nativeImage.createFromBitmap(Buffer.alloc(512 * 512 * 4, 255), { width: 512, height: 512 }).toPNG();
  const input = { title, desktop, data, executable, png, key: "a".repeat(32) };
  assert.equal(await createShortcut({ ...input, executable: "C:\\Other.exe" }), "unsupported");
  assert.equal(await createShortcut({ ...input, png: png.subarray(0, 24) }), "unsupported");
  assert.deepEqual(await readdir(desktop), [title + ".lnk"]);

  for (const [index, letter] of ["a", "b"].entries()) {
    const key = letter.repeat(32), arg = "dev.reslope.desktop:/launch/" + key;
    assert.equal(await createShortcut({ ...input, key }), "created");
    const path = join(desktop, title + " (" + (index + 2) + ").lnk");
    const link = await readWhenFree(path);
    assert.equal(link.target.toLowerCase(), executable.toLowerCase());
    assert.equal(link.args, arg);
    assert.equal(link.iconIndex, 0);
    assert.equal(link.icon, join(data, "shortcut-" + key, "icon.ico"));
    assert.ok(!nativeImage.createFromPath(link.icon).isEmpty());
    assert.equal(await shell.openPath(path), "");
    for (let n = 0; n < 100 && !existsSync(receipt); n++) await pause(100);
    assert.deepEqual(JSON.parse(await readFile(receipt, "utf8")), [arg]);
    await rm(receipt);
    await rm(path);
  }
  assert.equal(await readFile(original, "utf8"), "existing");
  await writeFile(join(root, "result"), "passed");
}

app.whenReady().then(run).then(() => app.exit(0), error => {
  console.error(error);
  app.exit(1);
});
