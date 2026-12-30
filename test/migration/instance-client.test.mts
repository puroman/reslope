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

test("preserves both cover policies while accepting servers without one", async () => {
  for (const value of [false, true, undefined, "true"]) {
    const client = createArtifactClient({ baseUrl: "https://example.test",
      fetch: async () => Response.json({ displayName: "Sample", illustratedCovers: value }) });
    assert.equal((await client.instance()).illustratedCovers, typeof value === "boolean" ? value : undefined);
  }
});

test("an unsuccessful response preserves the HTTP status", async () => {
  const client = createArtifactClient({ baseUrl: "https://example.test", fetch: async () => new Response(null, { status: 503 }) });
  await assert.rejects(client.instance(), error => error instanceof ArtifactApiError && error.status === 503);
});
