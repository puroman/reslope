import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { connections } from "../src/connections.ts";
import { jsonFile } from "../src/files.ts";

const { files } = phone;
beforeEach(() => files.clear());
afterEach(() => { phone.ends = phone.full = false; phone.unseen = undefined; });

it("keeps one file, written beside and moved into place", () => {
  const file = jsonFile("list.json");
  assert.equal(file.read(), null);
  file.write("1");
  file.write("2");
  assert.equal(file.read(), "2");
  assert.deepEqual([...files], [["documents/list.json", "2"]]);
});

it("reads the new text if the app was ended between the two steps of a move", () => {
  const file = jsonFile("list.json");
  file.write("1");
  phone.ends = true;
  assert.throws(() => file.write("2"));
  assert.equal(file.read(), "2");
  phone.ends = false;
  file.write("3");
  assert.deepEqual([...files], [["documents/list.json", "3"]]);
});

it("does not lose what such an end left behind if the next write fails", () => {
  const file = jsonFile("list.json");
  file.write("11");
  phone.ends = true;
  assert.throws(() => file.write("22"));
  phone.ends = false;
  phone.full = true;
  assert.throws(() => file.write("33"));
  assert.equal(file.read(), "22");
});

it("claims a place only where no file is, also if that file seems to be missing", () => {
  const file = jsonFile("list.json");
  file.claim("1");
  assert.deepEqual([...files], [["documents/list.json", "1"]]);
  assert.throws(() => file.claim("2"));
  phone.unseen = /./;
  assert.throws(() => file.claim("3"));
  phone.unseen = undefined;
  assert.equal(file.read(), "1");
});

it("keeps the list of servers there, and no secret", async () => {
  const added = await connections.add({ baseUrl: "https://team.example.test", label: "Team" }, { accessToken: "secret-token" });
  assert.deepEqual((await connections.list()).map(({ id, label }) => [id, label]), [[added.id, "Team"]]);
  const text = files.get("documents/servers.json")!;
  assert.match(text, /team\.example\.test/);
  assert.doesNotMatch(text, /secret-token/);
  assert.notEqual((await connections.add({ baseUrl: "https://team.example.test" })).id, added.id);
});
