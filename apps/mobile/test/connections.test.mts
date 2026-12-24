import assert from "node:assert/strict";
import { it } from "node:test";
import { addServer } from "../src/connections.ts";

it("adds the address that the shared rules read", async () => {
  for (const [typed, baseUrl] of [["team.example.test", "https://team.example.test"], ["http://127.0.0.1:4310/", "http://127.0.0.1:4310"]]) {
    const added = await addServer(typed);
    assert.ok("id" in added);
    assert.deepEqual([added.baseUrl, added.allowInsecureHttp], [baseUrl, false]);
  }
});

it("names the problem of an address that it does not add", async () => {
  assert.deepEqual(await addServer("ftp://team.example.test"), { problem: "invalid", address: "ftp://team.example.test" });
  assert.deepEqual(await addServer("http://10.0.4.12:3000"), { problem: "insecure", address: "http://10.0.4.12:3000" });
});
