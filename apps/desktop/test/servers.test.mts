import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { memoryStores } from "@reslope/connections";
import { checkServer, type Answer } from "../src/servers/check";
import { createServers } from "../src/servers/list";
import { fileStore } from "../src/store";

const instance = { displayName: "Team", signInEnabled: true, apiVersions: ["1"] };
const says = (body: unknown, status = 200) => async (): Promise<Answer> => ({ status, body: typeof body === "string" ? body : JSON.stringify(body) });
const never = async () => assert.fail("Nothing may be sent to this address");

for (const [typed, asked] of [
  ["team.example.test", "https://team.example.test"],
  ["  https://team.example.test/  ", "https://team.example.test"],
  ["HTTPS://Team.Example.test/reslope/?q=1#top", "https://team.example.test/reslope"],
  ["localhost:4310", "http://localhost:4310"],
  ["127.0.0.1:4310/reslope", "http://127.0.0.1:4310/reslope"],
  ["localhost.example.test", "https://localhost.example.test"],
]) {
  it(`reads ${typed}`, async () => {
    const addresses: string[] = [];
    const checked = await checkServer(typed, false, async address => { addresses.push(address); return says(instance)(); });
    assert.deepEqual(checked, { found: { baseUrl: asked, allowInsecureHttp: false, name: "Team" } });
    assert.deepEqual(addresses, [asked + "/api/v1/instance"]);
  });
}

for (const typed of ["", "not an address", "file:///etc/hosts", "javascript:alert(1)", "https://user:secret@team.example.test", "https://team.example.test/a%2fb"]) {
  it(`refuses “${typed}” without a request`, async () => {
    const checked = await checkServer(typed, true, never);
    assert.ok("problem" in checked && checked.problem === "invalid");
  });
}

it("sends nothing over plain http to another computer until that is allowed", async () => {
  assert.deepEqual(await checkServer("http://10.0.4.12:3000", false, never), { problem: "insecure", address: "http://10.0.4.12:3000" });
  assert.deepEqual(await checkServer("http://10.0.4.12:3000", true, says(instance)),
    { found: { baseUrl: "http://10.0.4.12:3000", allowInsecureHttp: true, name: "Team" } });
});

for (const [name, read, problem] of [
  ["no answer", async () => { throw new Error("No answer in time"); }, "unreachable"],
  ["a proxy without its server", says("Bad gateway", 502), "unreachable"],
  ["a redirect", says("", 302), "moved"],
  ["a web page", says("<!doctype html>"), "other"],
  ["an empty or cut answer", says(""), "other"],
  ["a missing page", says(instance, 404), "other"],
  ["other JSON", says({ displayName: "Team" }), "other"],
  ["null", says("null"), "other"],
  ["0.2, which has no list of versions", says({ displayName: "Team", signInEnabled: true }), "old"],
  ["a later version of the API", says({ ...instance, apiVersions: ["2"] }), "new"],
] as const) {
  it(`explains ${name}`, async () => {
    assert.deepEqual(await checkServer("team.example.test", false, read), { problem, address: "team.example.test" });
  });
}

it("cleans the name that a server chose", async () => {
  const nameOf = async (displayName: string) => {
    const checked = await checkServer("team.example.test", false, says({ ...instance, displayName }));
    return "found" in checked && checked.found.name;
  };
  assert.equal(await nameOf(" Team\u202e\n\u200b  A "), "Team A");
  for (const blank of ["", "\u0000 ", "\u3164", "\u2800 \u2800", "\u115f\u1160\uffa0"]) assert.equal(await nameOf(blank), "team.example.test");
  assert.equal(await nameOf("x".repeat(500)), "x".repeat(60));
});

const found = (name: string, baseUrl = `https://${name.toLowerCase()}.example.test`) => ({ baseUrl, allowInsecureHttp: false, name });
const names = async (servers: Awaited<ReturnType<typeof createServers>>) =>
  (await servers.entries()).map(({ name, current }) => name + (current ? "*" : ""));

it("opens what was added, and switches by place", async () => {
  const servers = await createServers(memoryStores().store);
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

it("lists an address once", async () => {
  const servers = await createServers(memoryStores().store);
  await servers.addForThisRun("https://team.example.test/");
  assert.deepEqual((await servers.entries()).map(({ name, saved }) => [name, saved]), [["team.example.test", false]]);
  await servers.add(found("Team"));
  await servers.add(found("Studio"));
  await servers.add(found("Team"));
  await servers.addForThisRun("https://team.example.test");
  assert.deepEqual(await names(servers), ["Team*", "Studio"]);
  assert.ok((await servers.entries()).every(entry => entry.saved));
});

it("opens the first server left after the current one is removed", async () => {
  const servers = await createServers(memoryStores().store);
  await servers.add(found("Team"));
  await servers.add(found("Studio"));
  await servers.addForThisRun("http://127.0.0.1:4310");
  await servers.remove((await servers.current())!.id);
  assert.deepEqual(await names(servers), ["Team*", "Studio"]);
  await servers.remove((await servers.entries())[1].id);
  assert.deepEqual(await names(servers), ["Team*"]);
  await servers.remove((await servers.current())!.id);
  assert.equal(await servers.current(), null);
});

it("keeps the list and the choice between starts, without servers of one run", async () => {
  const folder = await mkdtemp(join(tmpdir(), "reslope-servers-"));
  try {
    const path = join(folder, "new", "servers.json");
    const first = await createServers(fileStore(path));
    await first.add(found("Team"));
    await first.add(found("Studio"));
    await first.openAt(1);
    await first.addForThisRun("http://127.0.0.1:4310");
    assert.deepEqual(await names(await createServers(fileStore(path))), ["Team*", "Studio"]);
    assert.deepEqual(await readdir(join(folder, "new")), ["servers.json"]);
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    assert.doesNotMatch(await readFile(path, "utf8"), /token|secret|4310/i);
  } finally { await rm(folder, { recursive: true }); }
});

it("puts a damaged list aside and starts with an empty one", async () => {
  const folder = await mkdtemp(join(tmpdir(), "reslope-servers-"));
  try {
    const path = join(folder, "servers.json");
    for (const [index, damaged] of ['{"version":1,"connections":[{"id"', "", "null", '{"version":1}'].entries()) {
      await writeFile(path, damaged);
      const servers = await createServers(fileStore(path));
      assert.deepEqual(await servers.entries(), []);
      await servers.add(found("Team"));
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
    await assert.rejects(createServers(fileStore(newer)));
    await assert.rejects(createServers(fileStore(folder)));
    assert.equal(await readFile(newer, "utf8"), '{"version":2}');
  } finally { await rm(folder, { recursive: true }); }
});
