import { readFileSync } from "node:fs";
import { featureNames, serverFeatures, type ServerFeature } from "@reslope/contracts/features";
import { expect, it } from "vitest";
import { routes } from "../apps/api/src/http/listener";
import { createArtifactClient } from "../packages/client/src";

const app = routes("", new AbortController().signal);
const { version } = JSON.parse(readFileSync("package.json", "utf8"));

/** A new name needs its address here, and the address needs a route. */
const behind: Record<ServerFeature, string> = {
  "app-session": "POST /api/v1/auth/app-session",
  "comments-overview": "GET /api/v1/artifacts/:slug/comments/overview",
};

it("has a route behind every name", () => {
  expect(Object.keys(behind).sort()).toEqual(featureNames);
  const served = app.routes.map(({ method, path }) => method + " " + path);
  for (const [name, address] of Object.entries(behind)) expect(served, name).toContain(address);
});

it("explains every name in docs/API.md", () => {
  const rows = [...readFileSync("docs/API.md", "utf8").matchAll(/^\| `([a-z\d-]+)` \| (.+) \|$/gm)].map(([, name, line]) => [name, line]);
  expect(rows).toEqual(Object.entries(serverFeatures).sort());
});

it("says its release and what it can do", async () => {
  expect(version).not.toBe("0.0.0");
  expect(await (await app.request("http://localhost/api/v1/instance")).json()).toMatchObject({ release: version, features: featureNames });
});

/** Speaks to the real routes. `change` edits what the server says about itself. */
function connect(change: (instance: Record<string, unknown>) => unknown = instance => instance, probe?: () => Response) {
  const asked: string[] = [];
  const client = createArtifactClient({ baseUrl: "http://localhost", fetch: async (url, init) => {
    const { pathname } = new URL(String(url)), headers = new Headers(init?.headers);
    asked.push((init?.method ?? "GET") + " " + pathname);
    expect(init?.credentials).toBe("omit");
    expect([headers.get("authorization"), headers.get("cookie")]).toEqual([null, null]);
    if (pathname !== "/api/v1/instance") return probe ? probe() : app.request(String(url), init);
    return Response.json(change({ ...await (await app.request(String(url))).json(), signInEnabled: true }));
  } });
  return { client, asked };
}
/** What servers up to 0.3.2 say. */
const without = ({ release: _, features: __, ...instance }: Record<string, unknown>) => instance;
const probeOnly = ["GET /api/v1/instance", "GET /api/v1/auth/app-session"];

it("reads the list of this server and asks nothing else", async () => {
  const { client, asked } = connect();
  const instance = await client.instance();
  expect(instance).toMatchObject({ apiVersions: ["1"], release: version, features: featureNames });
  for (const name of featureNames as ServerFeature[]) expect(await client.hasFeature(instance, name)).toBe(true);
  expect(await client.appSignIn(instance)).toBe("ready");
  expect(asked).toEqual(["GET /api/v1/instance"]);
});

it("keeps names it does not know, and believes a list without a name", async () => {
  const { client, asked } = connect(instance => ({ ...instance, features: ["comments-overview", "time-travel"] }));
  const instance = await client.instance();
  expect(instance.features).toEqual(["comments-overview", "time-travel"]);
  expect(await client.hasFeature(instance, "app-session")).toBe(false);
  expect(await client.appSignIn(instance)).toBe("too-old");
  expect(asked).toHaveLength(1);
});

// 0.3.1 and 0.3.2 have the same route for this address as this server.
it("recognises 0.3.1 and 0.3.2, which have no list, with one more request", async () => {
  for (const ask of ["app-session", "comments-overview"] as const) {
    const { client, asked } = connect(without);
    expect(await client.hasFeature(await client.instance(), ask)).toBe(true);
    expect(asked).toEqual(probeOnly);
  }
  const { client } = connect(without);
  expect(await client.appSignIn(await client.instance())).toBe("ready");
});

it("recognises 0.3.0, which does not know the address", async () => {
  const { client, asked } = connect(without, () => new Response("404 Not Found", { status: 404 }));
  expect(await client.appSignIn(await client.instance())).toBe("too-old");
  expect(asked).toEqual(probeOnly);
  expect(await client.hasFeature(await client.instance(), "comments-overview")).toBe(false);
});

it("does not guess when something else answers", async () => {
  for (const status of [200, 401, 429, 502]) {
    const { client } = connect(without, () => new Response("Busy", { status }));
    await expect(client.appSignIn(await client.instance())).rejects.toMatchObject({ name: "ArtifactApiError", status });
  }
});

it("tells a server without sign-in from an old one, and asks it nothing", async () => {
  const { client, asked } = connect(instance => ({ ...without(instance), signInEnabled: false }));
  expect(await client.appSignIn(await client.instance())).toBe("off");
  expect(asked).toHaveLength(1);
});

it("drops junk", async () => {
  const text = "Your account is locked. Call 555 0100", long = "a".repeat(100_000);
  for (const release of [null, 3, {}, ["0.3.3"], "", text, "0.3.3 " + text, "0.3.3\n", "0.3.3-call.me.now", "9".repeat(50) + ".0.0", "<b>0.3.3</b>"]) {
    const { client } = connect(instance => ({ ...instance, release }));
    expect(await client.instance(), String(release)).not.toHaveProperty("release");
  }
  for (const release of ["0.4.0", "1.12.3-rc.1", "0.4.0-beta"]) {
    expect((await connect(instance => ({ ...instance, release })).client.instance()).release).toBe(release);
  }
  const mixed = [null, 1, {}, ["app-session"], text, "", "-", "App-Session", "app-session\n", long, "app-session"];
  expect(await connect(instance => ({ ...instance, features: mixed, apiVersions: [1, text, "1", long] })).client.instance())
    .toMatchObject({ features: ["app-session"], apiVersions: ["1"] });
  for (const value of [null, "app-session", 7, { length: 1, 0: "app-session", includes: 1 }]) {
    const { client } = connect(instance => ({ ...instance, features: value, apiVersions: value }));
    const instance = await client.instance();
    expect(instance).not.toHaveProperty("features");
    expect(instance).not.toHaveProperty("apiVersions");
    expect(await client.appSignIn(instance)).toBe("ready");
  }
});
