import assert from "node:assert/strict";
import test from "node:test";
import { ArtifactApiError, createArtifactClient } from "../../packages/client/src/index.ts";

const deployment = "https://example.test/hub";
const site = {
  slug: "test-artifact", title: "Test artifact", kind: "single", tags: ["project:alpha"],
  createdAt: 1000, updatedAt: 2000,
};
const kindCounts = { single: 1, folder: 0, document: 0 };
const query = { page: 0, q: "", sort: "updated", kind: "all", tags: [] };
const explore = { sites: [site], total: 1, query: { ...query, scope: "public" }, kindCounts };
const feed = {
  ...explore,
  viewer: { userId: "fixture-user", displayName: null, guest: false },
  sites: [{ ...site, authorName: null, relationship: "owned", pinned: false, visibility: "private", access: "private" }],
  query: { ...query, scope: "feed", folder: "all", sharing: "all" },
  folders: { folders: [], assign: {} },
  counts: { all: 1, unfiled: 1, byId: {} },
  permissions: {},
};

test("feed preserves the deployment mount and repeated tags and forwards a session only to the API", async () => {
  const { signal } = new AbortController();
  const client = createArtifactClient({
    baseUrl: deployment,
    fetch: async (url, init) => {
      assert.equal((url as URL).pathname, "/hub/api/v1/feed");
      assert.deepEqual((url as URL).searchParams.getAll("tag"), ["project:alpha", "project:beta"]);
      assert.equal((url as URL).searchParams.get("page"), "0");
      assert.equal((url as URL).searchParams.get("scope"), "owned");
      assert.equal((url as URL).searchParams.get("return_to"), null);
      assert.equal(init!.signal, signal);
      assert.equal(init!.redirect, "error");
      assert.equal(init!.credentials, "omit");
      assert.equal((init!.headers as Headers).get("cookie"), "__Host-reslope_session=private-fixture");
      assert.equal((init!.headers as Headers).get("x-forwarded-proto"), "https");
      assert.equal((init!.headers as Headers).get("authorization"), null);
      return Response.json(feed);
    },
  });
  const filters = new URLSearchParams("page=0&scope=owned&tag=project:alpha&tag=project:beta&return_to=/");
  assert.deepEqual(await client.feed(filters, { signal, credential: { cookie: "__Host-reslope_session=private-fixture", protocol: "https" } }), feed);
});

test("feed accepts a separate bearer and preserves authorization status and error code", async () => {
  const client = createArtifactClient({
    baseUrl: deployment,
    fetch: async (url, init) => {
      assert.deepEqual((url as URL).searchParams.getAll("tag"), ["one", "two"]);
      assert.equal(init!.credentials, "omit");
      assert.equal((init!.headers as Headers).get("authorization"), "Bearer personal-fixture");
      assert.equal((init!.headers as Headers).get("cookie"), null);
      return Response.json({ error: "This grant cannot read artifacts", code: "insufficient_scope" }, { status: 403 });
    },
  });
  await assert.rejects(client.feed({ tags: ["one", "two"] }, { credential: { bearer: "personal-fixture" } }),
    error => error instanceof ArtifactApiError && error.status === 403 && error.code === "insufficient_scope");
});

test("feed can use a browser session and distinguish an anonymous response", async () => {
  const client = createArtifactClient({
    baseUrl: deployment,
    fetch: async (_url, init) => {
      assert.equal(init!.credentials, "same-origin");
      assert.equal((init!.headers as Headers).get("authorization"), null);
      return Response.json({ error: "Please sign in" }, { status: 401 });
    },
  });
  await assert.rejects(client.feed(), error => error instanceof ArtifactApiError && error.status === 401);
});

test("instance and explore omit ambient and explicit credentials", async () => {
  const client = createArtifactClient({
    baseUrl: deployment,
    fetch: async (url, init) => {
      assert.equal(init!.credentials, "omit");
      assert.equal((init!.headers as Headers).get("cookie"), null);
      assert.equal((init!.headers as Headers).get("authorization"), null);
      if ((url as URL).pathname.endsWith("/instance")) {
        return Response.json({ displayName: "Test instance", signInEnabled: true, guestSignInEnabled: false, secret: "fixture" });
      }
      assert.equal((url as URL).pathname, "/hub/api/v1/explore");
      assert.deepEqual((url as URL).searchParams.getAll("tag"), ["alpha", "beta"]);
      assert.equal((url as URL).searchParams.get("scope"), null);
      assert.equal((url as URL).searchParams.get("folder"), null);
      return Response.json(explore);
    },
  });
  assert.deepEqual(await client.instance(), { displayName: "Test instance", signInEnabled: true, guestSignInEnabled: false });
  assert.deepEqual(await client.explore(new URLSearchParams("tag=alpha&tag=beta&scope=owned&folder=private")), explore);
});
