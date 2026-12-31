import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { createConnections, memoryStores } from "@reslope/connections";
import { launchIdentity } from "@reslope/contracts/launch";
import { belongsTo, readShortcut, saveShortcut, selection } from "../src/shortcuts/records.ts";
import { destination, readerSlug } from "../src/rules.ts";

const server = "https://example.test/tools/team", { origin } = new URL(server);
const owner = "account-mia", slug = "summer", id = "plan1";
const account = createHash("sha256").update(launchIdentity(owner, id)).digest("hex");
const info = { id, account, slug, versionId: "revision1", share: "private", title: "Private plans" };
const url = "dev.reslope.desktop:/launch/";
const name = { slug, title: "My calendar", icon: "blue", personalized: true };
const active = () => true;

it("keeps the command in the top-level shell and distinguishes the stable route from a revision", () => {
  const at = { origin, base: "/tools/team" };
  const command = server + "/api/desktop/create-shortcut";
  assert.equal(destination(command, at), "shortcut");
  for (const suffix of ["?title=one", "#name", "/", "?"]) assert.equal(destination(command + suffix, at), null);
  assert.equal(destination(command.replace("/team", "/other"), at), null);
  assert.equal(readerSlug(server + "/launch/" + id + "/" + account, at), "");
  assert.equal(readerSlug(server + "/launch/" + id + "/secret", at), null);
  assert.equal(readerSlug(server + "/s/page?version=early", at), "page");
});

it("allows only the bundled artwork and an explicit label, with a private default", () => {
  assert.deepEqual(selection({ ...name, personalized: false }), { slug, title: "Reslope", icon: "reslope" });
  assert.deepEqual(selection({ ...name, personalized: "true" }), { slug, title: "Reslope", icon: "reslope" });
  assert.deepEqual(selection({ ...name, title: "   My\ncalendar  " }), { slug, title: "My calendar", icon: "blue" });
  for (const change of [{ title: "\0" }, { slug: "path?share=secret" }, { icon: "../input" }, { icon: "https://example.test/file" }]) {
    assert.equal(selection({ ...name, ...change }), null);
  }
});

it("persists only the exact account and mount binding, under a fresh local key", async t => {
  const directory = await mkdtemp(join(tmpdir(), "reslope-shortcuts-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const list = createConnections(memoryStores());
  const add = (baseUrl: string, subject: string) => list.add({ baseUrl, account: { subject } });
  const connection = await add(server, owner);
  const lookup = async (address: string) => {
    assert.equal(address, server + "/api/v1/artifacts/summer/launch");
    return info;
  };
  const keys = new Set<string>();
  for (const local of [false, true]) {
    assert.equal(await saveShortcut(name, connection, local, directory, lookup, active, async details => {
      const { key } = details;
      assert.match(key, /^[0-9a-f]{32}$/);
      assert.deepEqual(details, { key, title: name.title, icon: name.icon });
      keys.add(key);
      const file = join(directory, "shortcuts", key + ".json");
      if (process.platform !== "win32") assert.equal((await stat(file)).mode & 0o777, 0o600);
      const record = await readShortcut(directory, url + key);
      assert.deepEqual(record, { id, account, server: local ? null : server });
      assert.deepEqual(JSON.parse(await readFile(file, "utf8")), record);
      assert.ok(belongsTo(record!, connection, local));
      assert.ok(!belongsTo(record!, connection, !local));
      assert.ok(!belongsTo(record!, await add(server, "account-jai"), false));
      assert.ok(!belongsTo(record!, await add(origin, owner), false));
      for (const bad of ["../" + key, key + "?", key + "#", key + "/a", key + "?share=x"]) {
        assert.equal(await readShortcut(directory, url + bad), null);
      }
      await writeFile(file, JSON.stringify({ ...record, id: "../escape" }));
      assert.equal(await readShortcut(directory, url + key), null);
      return "created";
    }), "created");
  }
  assert.equal(keys.size, 2);
});

it("discards failed, unsupported, cancelled and superseded requests", async t => {
  const directory = await mkdtemp(join(tmpdir(), "reslope-shortcuts-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const connection = await createConnections(memoryStores()).add({ baseUrl: server, account: { subject: owner } });
  const unexpected = async (): Promise<never> => assert.fail("must not prompt");
  await assert.rejects(saveShortcut({ ...name, siteId: "replaced" }, connection, false, directory, async () => info, active, unexpected), /Shortcut unavailable/);
  for (const reply of [{ ...info, slug: "changed" }, { ...info, account: "a".repeat(64) }, {}]) {
    await assert.rejects(saveShortcut(name, connection, false, directory, async () => reply, active, unexpected), /Shortcut unavailable|account changed/);
  }
  for (const result of ["unsupported", "cancelled"] as const) {
    assert.equal(await saveShortcut(name, connection, false, directory, async () => info, active, async () => result), result);
  }
  await assert.rejects(saveShortcut(name, connection, false, directory, async () => info, active, async () => { throw new Error("Write failed"); }), /Write failed/);
  let visible = true;
  assert.equal(await saveShortcut(name, connection, false, directory, async () => { visible = false; return info; }, () => visible, unexpected), "cancelled");
  assert.deepEqual(await readdir(join(directory, "shortcuts")), []);
});
