import assert from "node:assert/strict";
import test from "node:test";
import { ArtifactApiError, createArtifactClient } from "../../packages/client/src/index.ts";

test("instance settings preserve the deployment subpath, abort signal and public projection", async () => {
  const { signal } = new AbortController();
  const client = createArtifactClient({
    baseUrl: "https://example.test/hub",
    fetch: async (url, init) => {
      assert.equal(String(url), "https://example.test/hub/api/v1/instance");
      assert.equal(init!.signal, signal);
      return Response.json({ displayName: "Sample", privateSetting: "test-only" });
    },
  });
  assert.deepEqual(await client.instance(signal), { displayName: "Sample" });
});

test("an unsuccessful response preserves the HTTP status", async () => {
  const client = createArtifactClient({ baseUrl: "https://example.test", fetch: async () => new Response(null, { status: 503 }) });
  await assert.rejects(client.instance(), error => error instanceof ArtifactApiError && error.status === 503);
});

test("the client accepts only independent look values, never markup or styles", async () => {
  const read = (options: object) => createArtifactClient({
    baseUrl: "https://example.test",
    fetch: async () => Response.json({ displayName: "Sample", ...options }),
  }).instance();
  const look = { displayName: "Sample", mark: "M2 4h20L12 22Z", color: "#123A56", theme: "warm" };
  assert.deepEqual(await read({ ...look, css: "body{}" }), look);
  for (const mark of ["hello", "M0", "M1 2", "M0,0L2", "M1 2Z3", "M1 2L3 4,", "M0 0A2 3 0 2 0 4 5", "M0 0L1e999 2", "M1e39 0L1 1", "M0 0h-10000", "M2 12a6 6 0 0 , 1 12 0z", "M2 12a6 6 0 0 1 , 12 0z", "<path/>", "M0 0" + "h1".repeat(2000), 1])
    assert.deepEqual(await read({ ...look, mark }), { displayName: "Sample", theme: "warm", color: look.color });
  for (const color of ["#fff", "123abc", "#12345678", "#abcdeG", "red", "#123abc;", ["#123456"]])
    assert.deepEqual(await read({ ...look, color }), { displayName: "Sample", theme: "warm", mark: look.mark });
  for (const theme of ["dark", "constructor", ["warm"], null])
    assert.deepEqual(await read({ ...look, theme }), { displayName: "Sample", color: look.color, mark: look.mark });
});
