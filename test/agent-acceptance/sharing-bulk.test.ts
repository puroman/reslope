import { expect, it, vi } from "vitest";
import { POST as createFolder } from "@/lib/application/account/filing";
import { insertOauthTokens } from "@/lib/db-accounts";
import { SCOPE_READ } from "@/lib/delegation/scopes";
import { createId } from "@/lib/metadata-model";
import { hashTokenSecret, OAUTH_ACCESS_TOKEN_PREFIX } from "@/lib/publish-token";
import { bearer, jsonHeaders, member, open, origin, post, rpc, type Peer } from "../remote-mcp/session";

type Owner = Awaited<ReturnType<typeof member>>;
const publish = async (owner: Peer, title: string) => (await owner.ok("publish", { title, html: `<h1>${title}</h1>`, share: false })).slug as string;
/** Folder creation has no MCP tool yet. */
async function folder({ headers }: Owner, name: string): Promise<string> {
  const reply = await createFolder(new Request(origin + "/api/v1/me/folders", { method: "POST", headers, body: JSON.stringify({ name }) }));
  return (await reply.json()).folder.id;
}
const audience = async (owner: Peer, slug: string) => (await owner.ok("sharing_summary", { slugs: [slug] })).states[slug].policy.audience;
/** Previews, checks that nothing was saved yet, then confirms. */
async function confirm(owner: Peer, tool: string, args: object, unchanged: () => Promise<unknown>) {
  const before = await unchanged(), preview = await owner.ok(tool, args);
  expect(preview.applied).toBeUndefined();
  expect(await unchanged()).toEqual(before);
  await owner.refused(tool, { ...args, confirmation: "another preview" });
  expect(await unchanged()).toEqual(before);
  expect((await owner.ok(tool, { ...args, confirmation: preview.confirmation })).applied).toBe(true);
  return preview;
}

it("sets and clears the sharing that new artifacts start with", async () => {
  const owner = await member("author");
  const { defaultTenant } = await owner.ok("sharing_defaults");
  const workspace = { workspace_id: defaultTenant.id };
  const before = await owner.ok("sharing_defaults", workspace);
  const policy = { audience: "login", comments: false };
  expect(await owner.ok("set_sharing_defaults", { ...workspace, policy, expected_revision: before.revision })).toMatchObject({ policy, inherited: false });
  await owner.refused("set_sharing_defaults", { ...workspace, policy: null, expected_revision: before.revision });
  expect((await owner.ok("sharing_defaults", workspace)).policy).toEqual(policy);
  await owner.ok("set_sharing_defaults", { ...workspace, policy: null });
  expect(await owner.ok("sharing_defaults", workspace)).toEqual(before);

  const stranger = await member("stranger");
  await stranger.refused("set_sharing_defaults", { workspace_id: "unknown", policy });
});

it("changes access to several artifacts after a preview, and only for their owner", async () => {
  const owner = await member("author"), reader = await member("reader");
  const slugs = [await publish(owner, "Tide tables"), await publish(owner, "Salt marsh")];
  await reader.refused("sharing_batch", { slugs, audience: "anyone" });
  await reader.refused("read", { slug: slugs[0] });

  // An address works in place of an identifier.
  const args = { slugs: [`${origin}/s/${slugs[0]}`, slugs[1]], audience: "anyone" };
  const preview = await confirm(owner, "sharing_batch", args, () => owner.ok("sharing_summary", { slugs }));
  expect(preview.items.map((item: { slug: string }) => item.slug).sort()).toEqual([...slugs].sort());
  for (const slug of slugs) {
    expect(await audience(owner, slug)).toBe("anyone");
    expect((await reader.ok("read", { slug })).slug).toBe(slug);
  }
  expect((await reader.ok("sharing_summary", { slugs })).states).toEqual({});
});

it("shares a folder, moves artifacts through it and stops sharing it", async () => {
  const owner = await member("author"), reader = await member("reader");
  const folder_id = await folder(owner, "Estuary"), slug = await publish(owner, "Marsh orchids"), late = await publish(owner, "Sea lavender");
  await owner.ok("move", { slug, folder_id });
  const scope = () => owner.ok("sharing_scope", { folder_id });
  expect(await scope()).toMatchObject({ enabled: false, url: null, eligible: 1 });
  await reader.refused("sharing_scope", { folder_id });

  const start = await confirm(owner, "set_sharing_scope", { folder_id, enabled: true, policy: { audience: "login", comments: true } }, scope);
  expect(start.items).toMatchObject([{ slug, after: { audience: "login" } }]);
  expect(await scope()).toMatchObject({ enabled: true, following: 1, url: expect.stringMatching(new RegExp(`^${origin}/c/`)) });
  expect((await owner.ok("sharing_summary")).sharedFolders).toEqual([folder_id]);
  await reader.ok("read", { slug });

  // Plain filing refuses a shared folder; the move with a preview opens the artifact.
  await owner.refused("move", { slug: late, folder_id });
  await reader.refused("read", { slug: late });
  await confirm(owner, "sharing_move", { slugs: [late], folder_id }, () => owner.ok("sharing_summary", { slugs: [late] }));
  await reader.ok("read", { slug: late });
  await confirm(owner, "sharing_move", { slugs: [late], folder_id: null }, () => owner.ok("sharing_summary", { slugs: [late] }));
  await reader.refused("read", { slug: late });

  await confirm(owner, "set_sharing_scope", { folder_id, enabled: false, delete_folder: true }, scope);
  expect((await owner.ok("folders")).folders).toEqual([]);
  await reader.refused("read", { slug });
});

it("shares and closes the whole collection", async () => {
  const owner = await member("author"), slug = await publish(owner, "Glasswort");
  const scope = () => owner.ok("sharing_scope", { folder_id: null });
  await confirm(owner, "set_sharing_scope", { folder_id: null, enabled: true, policy: { audience: "anyone", comments: false } }, scope);
  expect(await owner.ok("sharing_summary", { slugs: [slug] })).toMatchObject({ allShared: true, states: { [slug]: { source: "all" } } });
  await confirm(owner, "set_sharing_scope", { folder_id: null, enabled: false }, scope);
  expect((await owner.ok("sharing_summary")).allShared).toBe(false);
  expect(await audience(owner, slug)).toBe("private");
});

it("has no personal sharing for an operator credential", async () => {
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator-shelf");
  const operator = await open("operator-shelf");
  await operator.refused("sharing_summary");
  await operator.refused("sharing_defaults");
  await operator.refused("set_sharing_scope", { folder_id: null, enabled: true });
});

it("lets a read grant look but not change", async () => {
  const owner = await member("author"), slug = await publish(owner, "Cordgrass"), now = Date.now();
  const token = OAUTH_ACCESS_TOKEN_PREFIX + createId("oauth");
  await insertOauthTokens([{
    id: hashTokenSecret(token), kind: "access", grantId: createId("grant"), userId: owner.userId, clientName: "Viewer", clientId: "https://viewer.example.test",
    resource: origin + "/mcp", scope: SCOPE_READ, grantCreatedAt: now, createdAt: now,
    expiresAt: now + 120_000, absoluteExpiresAt: now + 120_000, lastUsedAt: null, revokedAt: null,
  }]);
  expect((await (await open(token)).ok("sharing_summary", { slugs: [slug] })).states[slug].policy.audience).toBe("private");
  const changes: [string, object][] = [
    ["sharing_batch", { slugs: [slug], audience: "anyone" }], ["sharing_move", { slugs: [slug], folder_id: null }],
    ["set_sharing_scope", { folder_id: null, enabled: true }], ["set_sharing_defaults", { workspace_id: "any", policy: null }],
  ];
  for (const [tool, args] of changes) expect((await post({ ...bearer(token), ...jsonHeaders }, rpc(tool, args))).status, tool).toBe(403);
});
