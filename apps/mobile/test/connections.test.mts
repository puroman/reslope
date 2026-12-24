import assert from "node:assert/strict";
import { it } from "node:test";
import { addServer } from "../src/connections.ts";

it("takes a bare name as an https address and keeps a full one", async () => {
  assert.equal((await addServer("team.example.test")).baseUrl, "https://team.example.test");
  assert.equal((await addServer("http://127.0.0.1:4310/")).baseUrl, "http://127.0.0.1:4310");
});

it("rejects what cannot be a server", async () => {
  for (const address of ["not a name", "http://team.example.test", "user:secret@team.example.test"]) {
    await assert.rejects(addServer(address), address);
  }
});
