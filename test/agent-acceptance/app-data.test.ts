import { expect, it } from "vitest";
import type { CapabilityDeclaration } from "@reslope/contracts/capabilities";
import { createSite } from "@/lib/sites";
import { getUser } from "@/lib/db-accounts";
import { issueReadOnly, member, open } from "../remote-mcp/session";

const capabilities: CapabilityDeclaration = { user: {}, db: {
  sharing: [{ collection: "activities", target: "scores", fields: ["sport", "minutes"] }],
  rules: [{ path: "scores/{self}", write: "interact" }],
} };

async function club() {
  const owner = await member("captain"), user = await getUser(owner.userId);
  const { site } = await createSite({ mode: "paste", html: "<h1>Rowing club</h1>", capabilities }, { ownerId: owner.userId, tenantId: user?.tenantId ?? undefined });
  const { result: me } = await owner.ok("data_runtime", { slug: site.slug, action: "me" });
  const path = (name: string) => `data/users/${me.id}/private/activities/${name}`;
  return { owner, slug: site.slug, me, path };
}

it("asks an app what the user may do there, through MCP", async () => {
  const { owner, slug, me, path } = await club();
  const ask = async (args: object) => (await owner.ok("data_runtime", { slug, ...args })).result;
  expect(await ask({ action: "permissions" })).toMatchObject({ db: "granted", user: "granted" });
  expect(await ask({ action: "roles" })).toEqual({ isOwner: true, canEdit: true });
  expect(await ask({ action: "can", operation: "write", path: path("monday") })).toBe(true);
  const stranger = await member("visitor");
  await stranger.refused("data_runtime", { slug, action: "me" });
  await owner.ok("set_visibility", { slug, visibility: "public" });
  const theirs = (await stranger.ok("data_runtime", { slug, action: "me" })).result;
  expect(theirs.id).not.toBe(me.id);
  expect((await stranger.ok("data_runtime", { slug, action: "can", operation: "write", path: path("monday") })).result).toBe(false);
  expect(await owner.refused("data_runtime", { slug, action: "can" })).toMatchObject({ error: expect.stringContaining("operation and path") });
});

it("asks an app behind a passcode only with the proof of it", async () => {
  const { owner, slug } = await club(), visitor = await member("visitor");
  const { revision } = await owner.ok("get_main_sharing", { slug });
  const { passcode } = await owner.ok("set_main_sharing", { slug, action: "custom", audience: "passcode", comments: false, expected_revision: revision });
  await visitor.refused("data_runtime", { slug, action: "roles" });
  const { unlock_proof } = await visitor.ok("unlock", { slug, passcode });
  expect((await visitor.ok("data_runtime", { slug, action: "roles", unlock_proof })).result).toEqual({ isOwner: false, canEdit: false });
});

it("reviews, shares, withdraws and deletes the user's private records through MCP", async () => {
  const { owner, slug, me, path } = await club();
  const friend = await member("friend"), monday = path("monday"), score = `scores/${me.id}/activities/monday`;
  await owner.ok("set_visibility", { slug, visibility: "public" });
  for (const name of ["monday", "friday"]) await owner.ok("data_write", { slug, action: "set", path: path(name), data: { sport: "Row", minutes: 40, notes: "sore knee" } });
  const personal = (args: object) => owner.ok("data_personal", { slug, ...args });
  const row = async () => (await personal({ action: "review" })).records.find((record: { path: string }) => record.path === monday);
  const seen = async () => (await friend.ok("data_read", { slug, action: "get", path: score })).document;

  const first = await row();
  expect(first).toMatchObject({ shared: null, preview: { path: score, data: { sport: "Row", minutes: 40 } } });
  expect((await friend.ok("data_personal", { slug, action: "review" })).records).toEqual([]);
  await friend.refused("data_personal", { slug, action: "share", path: monday, review: first.review });
  expect(await seen()).toBeNull();

  await personal({ action: "share", path: monday, review: first.review });
  expect((await seen()).data).toEqual({ sport: "Row", minutes: 40 });
  expect(await owner.refused("data_personal", { slug, action: "withdraw", path: monday, review: first.review })).toMatchObject({ code: "conflict" });
  await personal({ action: "withdraw", path: monday, review: (await row()).review });
  expect(await seen()).toBeNull();

  await personal({ action: "delete", path: monday, review: (await row()).review });
  expect((await personal({ action: "export" })).documents).toMatchObject([{ path: path("friday"), data: { notes: "sore knee" } }]);
  await personal({ action: "delete_all", review: (await personal({ action: "review" })).review });
  expect((await personal({ action: "export" })).documents).toEqual([]);
});

it("lets a token that can only read review the records, and change none", async () => {
  const { owner, slug, path } = await club();
  await owner.ok("data_write", { slug, action: "set", path: path("monday"), data: { sport: "Row", minutes: 40 } });
  const reader = await open(await issueReadOnly(owner.userId));
  const state = await reader.ok("data_personal", { slug, action: "review" });
  expect(state).toMatchObject({ writable: false, records: [{ path: path("monday") }] });
  await expect(reader.invoke("data_personal", { slug, action: "delete_all", review: state.review })).rejects.toThrow(/insufficient_scope|reading only/);
  expect((await owner.ok("data_personal", { slug, action: "review" })).records).toHaveLength(1);
});

it("keeps records private with the smallest declaration, and lets the person export and delete them", async () => {
  const owner = await member("host"), user = await getUser(owner.userId);
  const { site } = await createSite({ mode: "paste", html: "<h1>Reading list</h1>", capabilities: { db: {}, user: {} } },
    { ownerId: owner.userId, tenantId: user?.tenantId ?? undefined });
  const { slug } = site, { result: me } = await owner.ok("data_runtime", { slug, action: "me" });
  const path = `data/users/${me.id}/imports`, data = { entries: [{ id: "one", title: "First" }] };
  await owner.ok("data_write", { slug, action: "set", path, data });
  await owner.ok("data_write", { slug, action: "set", path: "notes/welcome", data: { text: "Hello" } });
  await owner.ok("set_visibility", { slug, visibility: "public" });

  const friend = await member("friend"), read = (path: string) => friend.ok("data_read", { slug, action: "get", path });
  expect((await read("notes/welcome")).document.data).toEqual({ text: "Hello" });
  expect((await read(path)).document).toBeNull();
  await friend.refused("data_write", { slug, action: "set", path, data: {} });

  const personal = (args: object) => owner.ok("data_personal", { slug, ...args });
  expect((await personal({ action: "export" })).documents).toMatchObject([{ path, data }]);
  const { records: [record] } = await personal({ action: "review" });
  expect(record).toMatchObject({ path });
  await personal({ action: "delete", path, review: record.review });
  expect((await personal({ action: "export" })).documents).toEqual([]);
  expect((await read("notes/welcome")).document.data).toEqual({ text: "Hello" });
});
