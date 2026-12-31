import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { memoryStores } from "@reslope/connections";
import { nameOf } from "../src/names";
import { createServers } from "../src/servers/list";
import { fileStore } from "../src/store";

const found = (name: string, baseUrl = `https://${name.toLowerCase()}.example.test`) => ({ baseUrl, allowInsecureHttp: false, name });
const names = async (servers: Awaited<ReturnType<typeof createServers>>) =>
  (await servers.entries()).map(({ name, current }) => name + (current ? "*" : ""));

it("opens what was added, and switches by place", async () => {
  const servers = await createServers(nameOf, memoryStores().store);
  assert.equal(await servers.current(), null);
  await servers.add(found("Team"));
  await servers.add(found("Studio"));
  assert.deepEqual(await names(servers), ["Team", "Studio*"]);
  assert.equal((await servers.openAt(1))?.label, "Team");
  assert.deepEqual(await names(servers), ["Team*", "Studio"]);
  assert.equal(await servers.openAt(3), null);
  assert.equal(await servers.open("unknown"), null);
  assert.deepEqual(await names(servers), ["Team*", "Studio"]);
});

it("goes to the next one in the list and back, past both ends", async () => {
  const connection = { id: "this-computer", label: "This Mac", baseUrl: "", origin: "", allowInsecureHttp: true, account: {}, createdAt: 0, updatedAt: 0 };
  const servers = await createServers(nameOf, memoryStores().store, undefined, undefined, { connection, about: "Local library", shown: true });
  assert.equal(await servers.openBeside(1), null, "There is no other one");
  await servers.add(found("Team"));
  await servers.add(found("Studio"));
  const went = [];
  for (const step of [1, 1, 1, -1, -1] as const) went.push((await servers.openBeside(step))?.label);
  assert.deepEqual(went, ["This Mac", "Team", "Studio", "Team", "This Mac"]);
  assert.deepEqual(await names(servers), ["This Mac*", "Team", "Studio"]);
});

it("has the library on this computer in the first place, and never as a server", async () => {
  const { store } = memoryStores(), connection = { id: "this-computer", label: "This Mac", baseUrl: "", origin: "", allowInsecureHttp: true, account: {}, createdAt: 0, updatedAt: 0 };
  const open = (shown: boolean) => createServers(nameOf, store, undefined, undefined, { connection, about: "Local library", shown });
  let servers = await open(false);
  assert.equal(await servers.current(), null);
  assert.deepEqual(await names(servers), ["This Mac"]);
  await servers.add(found("Team"));
  await servers.add(found("Studio"));
  assert.deepEqual(await names(servers), ["This Mac", "Team", "Studio*"]);
  assert.equal(await servers.openAt(1), connection);
  assert.equal(await servers.current(), connection);
  assert.deepEqual(await names(servers), ["This Mac*", "Team", "Studio"]);
  assert.deepEqual((await servers.connections()).map(({ label }) => label), ["Team", "Studio"]);
  assert.equal(await servers.remove("this-computer"), false);
  // The list keeps the last server, and the app says whether the library was shown after it.
  assert.deepEqual(await names(servers = await open(false)), ["This Mac", "Team", "Studio*"]);
  assert.deepEqual(await names(servers = await open(true)), ["This Mac*", "Team", "Studio"]);
  assert.equal((await servers.openAt(2))?.label, "Team");
  assert.deepEqual(await names(servers), ["This Mac", "Team*", "Studio"]);
  // Any server can have this name too.
  const titles = async () => (await servers.entries()).map(({ title }) => title);
  assert.deepEqual(await titles(), ["This Mac", "Team", "Studio"]);
  await servers.add(found("This Mac", "https://mac.example.test"));
  assert.deepEqual(await titles(), ["This Mac · Local library", "Team", "Studio", "This Mac"]);
});

it("lists an address once", async () => {
  const servers = await createServers(nameOf, memoryStores().store);
  await servers.addForThisRun("https://team.example.test/");
  assert.deepEqual((await servers.entries()).map(({ name, saved }) => [name, saved]), [["team.example.test", false]]);
  const temporary = (await servers.current())!.id;
  assert.deepEqual(await servers.add(found("Team")), { opened: true, replaced: temporary });
  assert.deepEqual(await servers.add(found("Studio")), { opened: true, replaced: undefined });
  await servers.add(found("Team"));
  await servers.addForThisRun("https://team.example.test");
  assert.deepEqual(await names(servers), ["Team*", "Studio"]);
  assert.ok((await servers.entries()).every(entry => entry.saved));
});

it("lists an address for this run once, also when the app is started with it again", async () => {
  const servers = await createServers(nameOf, memoryStores().store);
  const first = await servers.addForThisRun("https://team.example.test/");
  await servers.addForThisRun("https://studio.example.test");
  assert.equal((await servers.addForThisRun("https://team.example.test"))?.id, first?.id);
  assert.deepEqual(await names(servers), ["team.example.test*", "studio.example.test"]);
});

it("keeps several accounts on one server, together and told apart by their account", async () => {
  const servers = await createServers(nameOf, memoryStores().store), baseUrl = "https://team.example.test";
  const add = (account: object, label = "Team", at = baseUrl) => servers.kept.add({ baseUrl: at, label, account });
  await servers.addForThisRun(baseUrl);
  const temporary = (await servers.current())!.id, ann = await add({ subject: "1", email: "ann@example.test" });
  await add({ subject: "1", email: "ann@example.test" }, "Studio", "https://studio.example.test");
  const ben = await add({ subject: "2", email: "ben@example.test" });
  // Only the one of this run goes.
  assert.deepEqual(await servers.settle(ben), { opened: true, replaced: temporary });
  assert.deepEqual(await servers.settle(ann), { opened: true, replaced: undefined });
  const titles = async () => (await servers.entries()).map(({ title, current }) => title + (current ? "*" : ""));
  assert.deepEqual(await titles(), ["Team · ann@example.test*", "Team · ben@example.test", "Studio"]);
  assert.equal((await servers.openAt(2))?.id, ben.id);
  // The one that is shown comes first, also when the server is added again.
  assert.deepEqual((await servers.keptAt(baseUrl)).map(({ id }) => id), [ben.id, ann.id]);
  await servers.add(found("Team"));
  await servers.addForThisRun(baseUrl);
  assert.deepEqual(await titles(), ["Team · ann@example.test", "Team · ben@example.test*", "Studio"]);

  await add({}, "Team", "https://other.example.test");
  for (const subject of ["3", "4"]) await add({ subject, displayName: "Guest" });
  assert.deepEqual(await titles(), [
    "Team · team.example.test · ann@example.test", "Team · team.example.test · ben@example.test*", "Team · team.example.test · Guest", "Team · team.example.test · Guest (2)",
    "Studio", "Team · other.example.test",
  ]);
  assert.deepEqual((await servers.entries()).map(({ shared }) => shared), [true, true, true, true, false, false]);
});

it("reads a list from before there were several accounts, and leaves the file as it is", async () => {
  const folder = await mkdtemp(join(tmpdir(), "reslope-servers-"));
  try {
    const path = join(folder, "servers.json"), row = (id: string, name: string, account: object) =>
      ({ id, baseUrl: `https://${name}.example.test`, origin: `https://${name}.example.test`, allowInsecureHttp: false, account, label: name, createdAt: 1, updatedAt: 2 });
    const before = JSON.stringify({ version: 1, currentId: "b", connections: [row("a", "team", { subject: "1", email: "ann@example.test", displayName: "Ann" }), row("b", "studio", {})] });
    await writeFile(path, before);
    const servers = await createServers(nameOf, fileStore(path));
    assert.deepEqual((await servers.entries()).map(({ id, title, account, current }) => [id, title, account, current]), [["a", "team", "ann@example.test", false], ["b", "studio", undefined, true]]);
    assert.equal(await readFile(path, "utf8"), before);
  } finally { await rm(folder, { recursive: true }); }
});

it("opens the first server left after the current one is removed", async () => {
  const { store } = memoryStores(), servers = await createServers(nameOf, store);
  const remove = async (id: string) => {
    assert.equal(await servers.remove(id), true);
    assert.equal(await servers.remove(id), false, "It is already leaving");
    const listed = await names(servers);
    // Until everything is cleared, the file still has it.
    await servers.forget(id);
    assert.deepEqual(await names(servers), listed);
  };
  await servers.add(found("Team"));
  await servers.add(found("Studio"));
  await servers.addForThisRun("http://127.0.0.1:4310");
  await remove((await servers.current())!.id);
  assert.deepEqual(await names(servers), ["Team*", "Studio"]);
  const [team, studio] = await servers.entries();
  await servers.remove(studio.id);
  assert.deepEqual(await names(await createServers(nameOf, store)), ["Team*", "Studio"]);
  // Added again meanwhile, it is a new one.
  await servers.add(found("Studio"));
  assert.deepEqual(await names(servers), ["Team", "Studio*"]);
  await servers.forget(studio.id);
  await remove((await servers.current())!.id);
  await remove(team.id);
  assert.equal(await servers.current(), null);
});

it("stays where it is when a server is removed while it opens", async () => {
  const { store } = memoryStores(), servers = await createServers(nameOf, store);
  for (const name of ["Team", "Brief", "Studio"]) await servers.add(found(name));
  const team = (await servers.connections())[0].id;
  const [opened] = await Promise.all([servers.open(team), servers.remove(team)]);
  assert.equal(opened, null);
  assert.deepEqual(await names(servers), ["Brief", "Studio*"]);
  await servers.forget(team);
  // The next start shows the same one.
  assert.deepEqual(await names(await createServers(nameOf, store)), ["Brief", "Studio*"]);
});

it("opens a server also when the list cannot be written, but adds none then", async () => {
  const { store } = memoryStores();
  let full = false;
  const servers = await createServers(nameOf, { read: store.read, write: async text => {
    if (full) throw new Error("The disk is full");
    await store.write(text);
  } });
  await servers.add(found("Team"));
  await servers.add(found("Studio"));
  full = true;
  assert.equal((await servers.openAt(1))?.label, "Team");
  assert.deepEqual(await names(servers), ["Team*", "Studio"]);
  for (const name of ["Brief", "Studio"]) await assert.rejects(servers.add(found(name)));
  assert.deepEqual(await names(servers), ["Team*", "Studio"]);
});

it("does not list a server whose removal the last start did not finish", async () => {
  const { store } = memoryStores(), before = await createServers(nameOf, store);
  await before.add(found("Team"));
  await before.add(found("Studio"));
  const { id } = (await before.current())!;
  const servers = await createServers(nameOf, store, undefined, [id, "gone"]);
  assert.deepEqual(await names(servers), ["Team*"]);
  // Not the one that is going.
  await servers.addForThisRun("https://studio.example.test");
  assert.deepEqual(await names(servers), ["Team", "studio.example.test*"]);
  for (const removed of [id, "gone"]) await servers.forget(removed);
  assert.deepEqual(await names(await createServers(nameOf, store)), ["Team*"]);
});

it("keeps the list and the choice between starts, without servers of one run", async () => {
  const folder = await mkdtemp(join(tmpdir(), "reslope-servers-"));
  try {
    const path = join(folder, "new", "servers.json");
    const first = await createServers(nameOf, fileStore(path));
    await first.add(found("Team"));
    await first.add(found("Studio"));
    await first.openAt(1);
    await first.addForThisRun("http://127.0.0.1:4310");
    assert.deepEqual(await names(await createServers(nameOf, fileStore(path))), ["Team*", "Studio"]);
    assert.deepEqual(await readdir(join(folder, "new")), ["servers.json"]);
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    assert.doesNotMatch(await readFile(path, "utf8"), /token|secret|127\.0\.0\.1/i);
  } finally { await rm(folder, { recursive: true }); }
});

it("puts a damaged list aside and starts with an empty one", async () => {
  const folder = await mkdtemp(join(tmpdir(), "reslope-servers-"));
  try {
    const path = join(folder, "servers.json");
    for (const [index, damaged] of ['{"version":1,"connections":[{"id"', "", "null", '{"version":1}'].entries()) {
      await writeFile(path, damaged);
      const store = fileStore(path), servers = await createServers(nameOf, store);
      assert.deepEqual([await servers.entries(), store.damaged()], [[], true]);
      await servers.add(found("Team"));
      assert.equal(store.damaged(), false);
      const aside = (await readdir(folder)).filter(name => name !== "servers.json");
      assert.equal(aside.length, index + 1);
      assert.ok((await Promise.all(aside.map(name => readFile(join(folder, name), "utf8")))).includes(damaged));
    }
  } finally { await rm(folder, { recursive: true }); }
});

it("does not replace a list that it cannot read", async () => {
  const folder = await mkdtemp(join(tmpdir(), "reslope-servers-"));
  try {
    const newer = join(folder, "newer.json");
    await writeFile(newer, '{"version":2}');
    await assert.rejects(createServers(nameOf, fileStore(newer)));
    await assert.rejects(createServers(nameOf, fileStore(folder)));
    // Nor does a write that fails leave anything behind.
    const store = fileStore(folder);
    await assert.rejects(store.write("{}"));
    assert.equal(store.unsaved(), 1);
    await assert.rejects(stat(folder + ".next"), { code: "ENOENT" });
    assert.equal(await readFile(newer, "utf8"), '{"version":2}');
  } finally { await rm(folder, { recursive: true }); }
});
