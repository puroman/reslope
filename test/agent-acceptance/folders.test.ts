import { expect, it, vi } from "vitest";
import { POST as share } from "@/lib/application/account/sharing-scopes";
import { member, open, origin, type Peer } from "../remote-mcp/session";

const publish = async (owner: Peer, title: string) =>
  (await owner.ok("publish", { title, html: "<h1>" + title + "</h1>", visibility: "private" })).slug as string;
const names = async (peer: Peer) => (await peer.ok("folders")).folders.map((folder: { name: string }) => folder.name).sort();

it("creates a folder, files an artifact in it and deletes it without losing the artifact", async () => {
  const owner = await member("author"), stranger = await member("stranger");
  const slug = await publish(owner, "Tide tables");
  const { folder } = await owner.ok("folder_create", { name: "  Field   notes " });
  expect(folder).toMatchObject({ id: expect.any(String), name: "Field notes" });
  expect(await names(owner)).toEqual(["Field notes"]);
  expect(await names(stranger)).toEqual([]);
  await owner.ok("move", { slug, folder_id: folder.id });

  await stranger.refused("folder_delete", { folder_id: folder.id });
  expect(await names(owner)).toEqual(["Field notes"]);

  expect(await owner.ok("folder_delete", { folder_id: folder.id })).toEqual({ deleted: true, id: folder.id });
  expect(await names(owner)).toEqual([]);
  expect((await owner.ok("read", { slug })).text).toContain("Tide tables");
  await owner.refused("folder_delete", { folder_id: folder.id });
});

it("imports folders, files only what the account can open and is safe to repeat", async () => {
  const owner = await member("author"), stranger = await member("stranger");
  const mine = await publish(owner, "Tide tables"), hidden = await publish(stranger, "Private log");
  const { folder } = await owner.ok("folder_create", { name: "Atlases" });
  const filing = {
    folders: [{ id: "a", name: "atlases" }, { id: "b", name: "Reports", tags: ["survey"] }],
    assign: { [mine]: "b", [hidden]: "b" },
  };
  const first = await owner.ok("folder_import", filing);
  expect(first.report).toEqual({ foldersCreated: 1, foldersMatched: 1, sitesFiled: 1, sitesSkipped: 1 });
  const reports = first.folders.find((row: { name: string }) => row.name === "Reports");
  expect(reports.tags).toEqual(["survey"]);
  expect(first.assign).toEqual({ [mine]: reports.id });
  expect(await names(owner)).toEqual(["Atlases", "Reports"]);

  const again = await owner.ok("folder_import", { ...filing, assign: { [mine]: "a" } });
  expect(again.report).toMatchObject({ foldersCreated: 0, foldersMatched: 2, sitesFiled: 0 });
  expect(again.assign).toEqual({ [mine]: reports.id });
  expect(again.folders.map((row: { id: string }) => row.id)).toContain(folder.id);
});

it("refuses to delete a shared folder", async () => {
  const owner = await member("author");
  const { folder } = await owner.ok("folder_create", { name: "Atlases" });
  const send = async (body: object) => {
    const response = await share(new Request(origin + "/api/v1/me/sharing/scopes", { method: "POST", headers: owner.headers, body: JSON.stringify(body) }));
    expect(response.status).toBe(200);
    return response.json();
  };
  const change = { folderId: folder.id, enabled: true, policy: { audience: "anyone", comments: true } };
  const { confirmation } = await send(change);
  await send({ ...change, confirmation });
  expect((await owner.refused("folder_delete", { folder_id: folder.id })).error).toMatch(/shar/i);
  expect(await names(owner)).toEqual(["Atlases"]);
});

it("refuses an operator credential, which has no personal folders", async () => {
  const key = "operator-fixture-key-0123456789abcdef";
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", key);
  const operator = await open(key);
  await operator.refused("folder_create", { name: "Atlases" });
  await operator.refused("folder_import", { folders: [{ id: "a", name: "Atlases" }] });
});
