import { expect, it, vi } from "vitest";
import { POST as shareFolder } from "@/lib/application/account/sharing-scopes";
import { PATCH as moderate } from "@/lib/application/account/admin-site";
import { rbacQuery } from "@/lib/db";
import { createUserFolder } from "@/lib/filing-service";
import { version } from "../../package.json";
import { bearer, member, open, origin, type Peer } from "../remote-mcp/session";

async function publish(owner: Peer, title: string, extra: object = {}) {
  return owner.ok("publish", { title, html: `<h1>${title}</h1>`, share: false, ...extra });
}

it("reads the server's public settings", async () => {
  vi.stubEnv("RESLOPE_PUBLIC_URL", origin);
  vi.stubEnv("RESLOPE_INSTANCE_DISPLAY_NAME", "Tide library");
  const agent = await member();
  expect(agent.sdk.getServerVersion()?.version).toBe(version);
  const info = await agent.ok("server_info");
  expect(info).toMatchObject({ displayName: "Tide library", signInEnabled: true, apiVersions: ["1"], release: version });
  expect(info.features).toContain("library-search");
});

it("opens a shared folder by its link and lists only what the caller may read", async () => {
  const owner = await member("author"), reader = await member("reader");
  const shared = await publish(owner, "Tide tables"), hidden = await publish(owner, "Private soundings");
  const folder = await createUserFolder(owner.userId, "Harbour");
  for (const { slug } of [shared, hidden]) await owner.ok("move", { slug, folder_id: folder.id });
  // Sharing a folder has no MCP tool here, so the owner does it over HTTP.
  const change = async (body: object) => {
    const response = await shareFolder(new Request(origin + "/api/v1/me/sharing-scopes", {
      method: "POST", headers: owner.headers, body: JSON.stringify({ folderId: folder.id, ...body }),
    }));
    expect(response.status).toBe(200);
    return response.json();
  };
  const share = async (body: object) => change({ ...body, confirmation: (await change(body)).confirmation });
  await share({ enabled: true, policy: { audience: "anyone", comments: true } });
  await owner.ok("set_visibility", { slug: hidden.slug, visibility: "private" });
  const [{ token }] = await rbacQuery("SELECT token FROM sharing_scopes WHERE folder_id=$1", [folder.id]);

  const found = await reader.ok("collection", { link: `${origin}/c/${token}` });
  expect(found).toMatchObject({ state: "ready", name: "Harbour", items: [{ slug: shared.slug, title: "Tide tables" }] });
  expect((await owner.ok("collection", { link: token })).items).toHaveLength(2);
  await reader.refused("collection", { link: `https://elsewhere.example/c/${token}` });
  await reader.refused("collection", { link: `${origin}/s/${shared.slug}` });
  await share({ enabled: false });
  expect((await reader.ok("collection", { link: String(token) })).state).toBe("unavailable");
});

it("finds a colleague by the start of their address", async () => {
  const owner = await member("author"), reader = await member("reader");
  expect((await owner.ok("people_search", { query: "read" })).users).toEqual([expect.objectContaining({ id: reader.userId, email: "reader@example.test" })]);
  expect((await owner.ok("people_search", { query: "nobody" })).users).toEqual([]);
});

it("shows the owner, and nobody else, what administrators did", async () => {
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator-fixture");
  const owner = await member("author"), { slug } = await publish(owner, "Estuary survey");
  await owner.ok("set_visibility", { slug, visibility: "public" });
  expect(await owner.ok("admin_activity", { slug })).toMatchObject({ entries: [], truncated: false });
  for (const takenDown of [true, false]) {
    const response = await moderate(new Request(`${origin}/api/v1/admin/artifacts/${slug}`, {
      method: "PATCH", headers: { ...bearer("operator-fixture"), "content-type": "application/json" }, body: JSON.stringify({ takenDown, reason: "Under review" }),
    }), { params: Promise.resolve({ slug }) });
    expect(response.status).toBe(200);
  }
  const { entries } = await owner.ok("admin_activity", { slug });
  expect(entries).toHaveLength(2);
  expect(entries.map((entry: { reason: string }) => entry.reason)).toContain("Under review");
  expect((await (await open("operator-fixture")).ok("admin_activity", { slug })).entries).toEqual(entries);
  await (await member("reader")).refused("admin_activity", { slug });
});

it("waits for a new version, and says when nothing changed", async () => {
  const owner = await member("author"), { slug, versionId } = await publish(owner, "Buoy readings");
  expect(await owner.ok("wait", { slug, timeout_seconds: 1 })).toMatchObject({ changed: null, versionId, after: versionId });
  const waiting = owner.ok("wait", { slug, timeout_seconds: 20 });
  await new Promise(resolve => setTimeout(resolve, 300));
  const next = await owner.ok("update", { slug, expected_version: versionId, html: "<h1>Evening</h1>" });
  expect(await waiting).toMatchObject({ changed: "version", versionId: next.versionId, after: versionId });
  // A change between two calls is not lost.
  expect(await owner.ok("wait", { slug, after: versionId })).toMatchObject({ changed: "version", versionId: next.versionId });
  await owner.refused("wait", { slug, after: "ver_unknown" });
  await owner.refused("wait", { slug, data: true });
  await (await member("reader")).refused("wait", { slug });
});

it("waits for shared data and continues where the last call ended", async () => {
  const owner = await member("author"), { slug, versionId } = await publish(owner, "Catch log", { capabilities: { db: {} } });
  const { dataUpdatedAt } = await owner.ok("wait", { slug, data: true, timeout_seconds: 1 });
  const waiting = owner.ok("wait", { slug, data: true, data_after: dataUpdatedAt, timeout_seconds: 20 });
  await new Promise(resolve => setTimeout(resolve, 300));
  await owner.ok("data_write", { slug, action: "set", path: "days/monday", data: { boats: 4 } });
  const found = await waiting;
  expect(found).toMatchObject({ changed: "data", versionId });
  expect(await owner.ok("wait", { slug, data: true, data_after: dataUpdatedAt })).toEqual(found);
  expect((await owner.ok("wait", { slug, data: true, data_after: found.dataUpdatedAt, timeout_seconds: 1 })).changed).toBeNull();
});
