import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { featureNames, serverFeatures, type ServerFeature } from "@reslope/contracts/features";
import { expect, it, onTestFinished } from "vitest";
import { clients } from "@/lib/client-directory";
import { routes } from "../apps/api/src/http/listener";
import { createArtifactClient } from "../packages/client/src";
import contract from "../packages/contracts/routes/instance.json";

const app = routes("", new AbortController().signal);
const { version } = JSON.parse(readFileSync("package.json", "utf8"));

const fits = (instance: unknown) => new AjvJsonSchemaValidator().getValidator(contract.schemas.PublicInstance as never)(instance).valid;

/** They change how other addresses behave, and have their own tests. */
const abilities = ["app-sign-in-phone", "comments-unique-quote", "exact-account", "expected-access", "expected-account", "new-names", "preview-frame", "publication-file", "sharing-confirmation", "start-private", "token-approvals", "token-notification-target", "token-notifications", "token-read", "token-scopes", "workspace-admin-sharing"] as const satisfies ServerFeature[];

/** A new name needs its address here, and the address needs a route. */
const behind: Record<Exclude<ServerFeature, typeof abilities[number]>, string> = {
  "admin-download": "GET /api/v1/admin/artifacts/:slug/download",
  "admin-sharing": "PUT /api/v1/admin/artifacts/:slug/sharing",
  "admin-versions": "GET /api/v1/admin/artifacts/:slug/versions",
  "app-session": "POST /api/v1/auth/app-session",
  "artifact-icons": "GET /api/icons/:slug",
  "artifact-launch": "GET /api/v1/artifacts/:slug/launch",
  "collection-entries": "GET /api/v1/feed",
  "comments-overview": "GET /api/v1/artifacts/:slug/comments/overview",
  "connector-tokens": "POST /api/v1/artifacts/:slug/connectors/:name/approve",
  "folder-tags": "PATCH /api/v1/me/folders/:id",
  "library-search": "GET /api/v1/feed",
  "mixed-feed": "GET /api/v1/feed",
  "notification-artifact": "GET /api/v1/notifications",
  "preview-address": "GET /api/v1/artifacts/:slug/preview-address",
  "template-address": "GET /api/v1/templates/:id",
  "template-library": "GET /api/v1/templates",
  "template-records": "GET /api/v1/templates",
  "token-sign-out": "DELETE /api/v1/me/tokens/current",
  "upload-cancel": "DELETE /api/v1/uploads/:versionId",
  "upload-list": "GET /api/v1/uploads",
  "workspace-artifacts": "GET /api/v1/workspaces/:workspaceId/artifacts",
};

it("has a route behind every name", () => {
  expect([...Object.keys(behind), ...abilities].sort()).toEqual(featureNames);
  const served = app.routes.map(({ method, path }) => method + " " + path);
  for (const [name, address] of Object.entries(behind)) expect(served, name).toContain(address);
});

it("lets sign-in return to the phone app", async () => {
  const [address] = serverFeatures["app-sign-in-phone"].match(/dev\.[^`]+/)!;
  const app = await clients.resolve("reslope-app");
  expect(clients.match(app!.redirectUris, address)).toBe("dev.reslope.app:/signed-in");
});

it("explains every name in docs/API.md", () => {
  const rows = [...readFileSync("docs/API.md", "utf8").matchAll(/^\| `([a-z][a-z\d-]+)` \| ([^|]+) \|$/gm)].map(([, name, line]) => [name, line]);
  expect(rows).toEqual(Object.entries(serverFeatures).sort());
});

it("says its release and what it can do", async () => {
  expect(version).not.toBe("0.0.0");
  const said = await (await app.request("http://localhost/api/v1/instance")).json();
  expect(said).toMatchObject({ release: version, features: featureNames });
  expect(fits(said)).toBe(true);
  expect(fits(without(said)), "an answer of 0.3.2").toBe(true);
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
  for (const device of ["computer", "phone"] as const) expect(await client.appSignIn(instance, device)).toBe("ready");
  expect(asked).toEqual(["GET /api/v1/instance"]);
});

it("needs both names on a phone, and never probes for it", async () => {
  for (const [features, answer] of [
    [undefined, "too-old"], [["app-session"], "too-old"], [["app-sign-in-phone"], "too-old"], [["app-session", "app-sign-in-phone"], "ready"],
  ] as const) {
    const { client, asked } = connect(instance => ({ ...without(instance), ...(features && { features }) }));
    expect(await client.appSignIn(await client.instance(), "phone"), String(features)).toBe(answer);
    expect(asked).toEqual(["GET /api/v1/instance"]);
  }
});

async function serve(answer: RequestListener) {
  const server = createServer(answer).listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => { server.close(); server.closeAllConnections(); });
  return "http://127.0.0.1:" + (server.address() as AddressInfo).port;
}

it.each(["instance", "auth/app-session"])("does not take an answer about %s from another server", async moved => {
  const old = { displayName: "Team", signInEnabled: true, apiVersions: ["1"] };
  const reached: string[] = [];
  const other = await serve((request, response) => {
    reached.push(request.url!);
    if (request.url!.endsWith("app-session")) response.writeHead(405).end();
    else response.end(JSON.stringify({ ...old, features: featureNames }));
  });
  const first = await serve((request, response) => {
    if (request.url === "/team/api/v1/" + moved) response.writeHead(302, { location: other + "/other/api/v1/" + moved }).end();
    else response.end(JSON.stringify(old));
  });
  const client = createArtifactClient({ baseUrl: first + "/team" });
  await expect((async () => client.appSignIn(await client.instance(), "computer"))()).rejects.toThrow();
  expect(reached).toEqual([]);
});

it("keeps names it does not know, and believes a list without a name", async () => {
  const { client, asked } = connect(instance => ({ ...instance, features: ["comments-overview", "time-travel"] }));
  const instance = await client.instance();
  expect(instance.features).toEqual(["comments-overview", "time-travel"]);
  expect(await client.hasFeature(instance, "app-session")).toBe(false);
  expect(await client.appSignIn(instance, "computer")).toBe("too-old");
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
  expect(await client.appSignIn(await client.instance(), "computer")).toBe("ready");
});

it("recognises 0.3.0, which does not know the address", async () => {
  const { client, asked } = connect(without, () => new Response("404 Not Found", { status: 404 }));
  expect(await client.appSignIn(await client.instance(), "computer")).toBe("too-old");
  expect(asked).toEqual(probeOnly);
  expect(await client.hasFeature(await client.instance(), "comments-overview")).toBe(false);
});

it("does not guess when something else answers", async () => {
  for (const status of [200, 401, 429, 502]) {
    const { client } = connect(without, () => new Response("Busy", { status }));
    await expect(client.appSignIn(await client.instance(), "computer")).rejects.toMatchObject({ name: "ArtifactApiError", status });
  }
});

it("tells a server without sign-in from an old one, and asks it nothing", async () => {
  const { client, asked } = connect(instance => ({ ...without(instance), signInEnabled: false }));
  expect(await client.appSignIn(await client.instance(), "computer")).toBe("off");
  expect(asked).toHaveLength(1);
});

it("drops junk", async () => {
  const text = "Your account is locked. Call 555 0100", long = "a".repeat(100_000);
  for (const release of [null, 3, {}, ["0.3.3"], "", text, "0.3.3 " + text, "0.3.3\n", "0.3.3-call.me.now", "9".repeat(50) + ".0.0", "<b>0.3.3</b>"]) {
    const { client } = connect(instance => ({ ...instance, release }));
    const instance = await client.instance();
    expect(instance, String(release)).not.toHaveProperty("release");
    expect(fits({ ...instance, release }), String(release)).toBe(false);
  }
  for (const release of ["0.4.0", "1.12.3-rc.1", "0.4.0-beta"]) {
    const instance = await connect(instance => ({ ...instance, release })).client.instance();
    expect(instance.release).toBe(release);
    expect(fits(instance)).toBe(true);
  }
  const mixed = [null, 1, {}, ["app-session"], text, "", "-", "App-Session", "app-session\n", long, "a".repeat(65), "app-session"];
  expect(await connect(instance => ({ ...instance, features: mixed, apiVersions: [1, text, "1", long] })).client.instance())
    .toMatchObject({ features: ["app-session"], apiVersions: ["1"] });
  for (const [name, kept] of [["a".repeat(64), true], ["a".repeat(65), false], ["App-Session", false], ["a--b", false]] as const) {
    const instance = await connect(instance => ({ ...instance, features: [name] })).client.instance();
    expect(instance.features).toEqual(kept ? [name] : []);
    expect(fits({ ...instance, features: [name] })).toBe(kept);
  }
  for (const value of [null, "app-session", 7, { length: 1, 0: "app-session", includes: 1 }]) {
    const { client } = connect(instance => ({ ...instance, features: value, apiVersions: value }));
    const instance = await client.instance();
    expect(instance).not.toHaveProperty("features");
    expect(instance).not.toHaveProperty("apiVersions");
    expect(await client.appSignIn(instance, "computer")).toBe("ready");
  }
});
