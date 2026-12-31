import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { it } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import sharp from "sharp";
import { createShortcut, removeShortcut } from "../src/shortcuts/linux.ts";

const key = "0123456789abcdef".repeat(2), other = "f".repeat(32);
const name = (id: string) => `dev.reslope.desktop.shortcut-${id}.desktop`;

async function fixture() {
  const home = mkdtempSync(join(tmpdir(), "reslope-linux-")), desktop = join(home, "Desktop");
  const data = join(home, "Reslope \\ data"), xdg = join(home, "My apps"), apps = join(xdg, "applications");
  const executable = join(home, 'A $HOME "quote" `tick` \\ & ;', "usr/lib/reslope/reslope");
  const png = await sharp({ create: { width: 512, height: 512, channels: 4, background: "teal" } }).png().toBuffer();
  mkdirSync(desktop);
  mkdirSync(join(dirname(executable), "resources"), { recursive: true });
  writeFileSync(join(dirname(executable), "resources/app.asar"), "");
  writeFileSync(executable, '#!/bin/sh\nprintf "%s\\n" "$@" > "$HOME/args"\n', { mode: 0o700 });
  const prior = { HOME: process.env.HOME, XDG_DATA_HOME: process.env.XDG_DATA_HOME };
  process.env.HOME = home;
  process.env.XDG_DATA_HOME = xdg;
  return {
    home, apps, file: join(apps, name(key)), icon: join(data, "shortcut-icons", key + ".png"),
    input: { key, title: "Reslope", png, desktop, data, executable },
    close() {
      for (const [k, v] of Object.entries(prior)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
      rmSync(home, { recursive: true, force: true });
    },
  };
}

const linux = process.platform === "linux" ? it : it.skip;
linux("creates independent private menu entries and removes only the chosen one", async () => {
  const { input, apps, icon, file, close } = await fixture();
  try {
    assert.equal(await createShortcut(input), "created");
    assert.equal(await createShortcut({ ...input, key: other }), "created");
    assert.deepEqual(readdirSync(apps).sort(), [name(key), name(other)]);
    assert.deepEqual(readdirSync(input.desktop), []);
    assert.deepEqual(readFileSync(icon), input.png);
    for (const path of [icon, file]) assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.match(readFileSync(file, "utf8"), /^Name=Reslope$/m);
    await removeShortcut(input);
    await removeShortcut(input);
    assert.deepEqual(readdirSync(apps), [name(other)]);
    assert.equal(existsSync(icon), false);
    unlinkSync(join(apps, name(other)));
    await removeShortcut({ ...input, key: other });
    assert.deepEqual(readdirSync(dirname(icon)), []);
    assert.ok(existsSync(input.executable));
  } finally { close(); }
});

linux("ignores a relative XDG data home and leaves a disabled Desktop alone", async () => {
  const { input, home, close } = await fixture();
  try {
    process.env.XDG_DATA_HOME = "relative";
    assert.equal(await createShortcut({ ...input, desktop: home }), "created");
    assert.ok(existsSync(join(home, ".local/share/applications", name(key))));
  } finally { close(); }
});

linux("rejects malformed input, uninstalled builds and Exec field codes before writing", async () => {
  const { input, apps, home, close } = await fixture();
  try {
    for (const change of [
      ...["../", key + "\n", key.toUpperCase(), key.slice(1), key + "?"].map(key => ({ key })),
      ...[" ", "a\0", "x\nExec=oops", "x\r[Desktop Action x]", "\u202ex", "x".repeat(1000)].map(title => ({ title })),
      { data: "../icons" }, { data: home + "\nExec=oops" }, { png: new Uint8Array() }, { png: Buffer.alloc(512) },
      { executable: "reslope" }, { executable: "/bin/sh" }, { executable: "/tmp/.mount_App/reslope" },
    ]) assert.equal(await createShortcut({ ...input, ...change }), "unsupported");
    for (const prefix of ["%U", "a=b", "a\nExec=bad", ".mount_Reslope"]) {
      const executable = join(home, prefix, "usr/lib/reslope/reslope");
      mkdirSync(dirname(executable), { recursive: true });
      renameSync(input.executable, executable);
      renameSync(join(dirname(input.executable), "resources"), join(dirname(executable), "resources"));
      assert.equal(await createShortcut({ ...input, executable }), "unsupported");
      input.executable = executable;
    }
    assert.equal(existsSync(apps), false);
    assert.equal(existsSync(input.data), false);
  } finally { close(); }
});

linux("does not overwrite stale entries, follow symlinks or leave a new icon on failure", async () => {
  const { input, apps, icon, file, close } = await fixture();
  try {
    mkdirSync(apps, { recursive: true });
    writeFileSync(file, "unrelated");
    await assert.rejects(createShortcut(input));
    assert.equal(readFileSync(file, "utf8"), "unrelated");
    assert.equal(existsSync(icon), false);
    unlinkSync(file);
    symlinkSync(input.executable, icon);
    await assert.rejects(createShortcut(input));
    assert.equal(existsSync(file), false);
    assert.match(readFileSync(input.executable, "utf8"), /^#!\/bin\/sh/);
    unlinkSync(icon);
    assert.equal(await createShortcut(input), "created");
    await assert.rejects(createShortcut(input));
    await assert.rejects(removeShortcut({ ...input, key: "../" + key }));
    assert.deepEqual(readFileSync(icon), input.png);
    writeFileSync(file, "replacement");
    await assert.rejects(removeShortcut(input));
    assert.equal(readFileSync(file, "utf8"), "replacement");
  } finally { close(); }
});

// Run with RESLOPE_TEST_GIO=1 and desktop-file-utils and gio on PATH. No desktop session required.
(process.env.RESLOPE_TEST_GIO === "1" ? linux : it.skip)("launches both keys through GIO with only one literal argument", async () => {
  const { input, apps, home, close } = await fixture();
  try {
    const env = { HOME: home, PATH: process.env.PATH, XDG_DATA_HOME: dirname(apps), XDG_CONFIG_HOME: join(home, "config"),
      XDG_CACHE_HOME: join(home, "cache"), XDG_DATA_DIRS: join(home, "empty"), GIO_USE_VFS: "local", LANG: "C.UTF-8" };
    const title = 'Résumé \\n %U $("touch nope") ; 文', args = join(home, "args");
    for (const id of [key, other]) {
      const file = join(apps, name(id));
      assert.equal(await createShortcut({ ...input, title, key: id }), "created");
      assert.ok(readFileSync(file, "utf8").includes("Name=" + title.replace("\\", "\\\\") + "\n"));
      execFileSync("desktop-file-validate", [file], { env, cwd: home });
      execFileSync("gio", ["launch", file], { env, cwd: home });
      for (let i = 0; i < 100 && !existsSync(args); i++) await wait(10);
      assert.equal(readFileSync(args, "utf8"), `dev.reslope.desktop:/launch/${id}\n`);
      unlinkSync(args);
    }
  } finally { close(); }
});
