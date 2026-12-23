import { expect, it, vi } from "vitest";
import { auditRow, recordSiteAudit } from "@/lib/audit";
import { resolveActor, type Viewer } from "@/lib/authz";
import { insertAudit, listAudit } from "@/lib/db-sites";
import { createSite, editSite, forkSite, rollbackTo } from "@/lib/sites";
import { account, signIn, workspace } from "./fixtures/administration";
import { adoptAnonymousSites, setSiteOwnerIfUnowned } from "./fixtures/legacy-identity";
import { committed, folderFiles, testAudit } from "./helpers";

workspace();

const guest = { kind: "anon", userId: null, anonId: "anon_notebook" } as const;
const visitor: Viewer = { isAdmin: false, session: null, anonId: null, editToken: "" };
it.each([
  ["operator", { isAdmin: true }, { kind: "admin" }],
  ["anonymous browser", { anonId: guest.anonId }, guest],
  ["edit token", { editToken: "old-editor" }, { kind: "legacy-token" }],
] as const)("attributes a change made by an %s", (_, evidence, expected) => {
  expect(resolveActor({ ...visitor, ...evidence })).toMatchObject(expected);
});

it.each([null, guest.anonId])("attributes the session and keeps browser evidence %s", async anonId => {
  const { id, session } = await signIn();
  expect(resolveActor({ ...visitor, session, anonId })).toMatchObject({ kind: "user", userId: id, anonId });
});

function notebook(audited = false) {
  return createSite({ mode: "folder", files: folderFiles({ "index.html": "<h1>Birds</h1>" }) },
    {}, audited ? testAudit() : undefined);
}

const edit = (slug: string, content: string, context = testAudit()) =>
  editSite(slug, { path: "index.html", content }, context);

it("the visual editor records its network and account details against the committed version", async () => {
  const { site } = await notebook();
  const author = { kind: "user", userId: "usr_naturalist", anonId: guest.anonId } as const;
  const input = testAudit({ actor: author, ip: "192.0.2.23", userAgent: "Notebook/2", method: "visual" });
  const change = committed(await edit(site.slug, "Wren", input));
  expect(await listAudit(site.id)).toMatchObject([{
    siteId: site.id, action: "edit", versionId: change!.version.id, editorKind: "user",
    actorUserId: author.userId, actorAnonId: author.anonId, ip: input.ip, userAgent: input.userAgent, method: "visual",
  }]);
});

it("claiming a notebook leaves the original browser as its anonymous editor", async () => {
  const { site } = await notebook();
  await edit(site.slug, "Swallow", testAudit({ actor: guest }));
  const original = await listAudit(site.id);
  expect(original).toMatchObject([{ editorKind: "anon", actorAnonId: guest.anonId, actorUserId: null }]);
  const owner = await account();
  expect(await setSiteOwnerIfUnowned(site.id, owner.id)).toBe(true);
  await adoptAnonymousSites(guest.anonId, owner.id);
  expect(await listAudit(site.id)).toEqual(original);
});

it("two saves produce two distinct version references in reverse order", async () => {
  const { site } = await notebook();
  const versions = [];
  for (const title of ["Sparrow", "Finch"]) {
    versions.unshift(committed(await edit(site.slug, title))!.version.id);
  }
  expect(new Set(versions).size).toBe(2);
  expect((await listAudit(site.id)).map(row => row.versionId)).toEqual(versions);
});

it("history starts at creation on the original and at the fork on its copy", async () => {
  const { site, version } = await notebook(true);
  const history = async (id: string) => (await listAudit(id)).map(event => event.action);
  expect(await history(site.id)).toEqual(["create"]);
  const copy = await forkSite(site.slug, {}, testAudit());
  expect(await history(copy!.site.id)).toEqual(["fork"]);
  await edit(site.slug, "New sightings");
  await rollbackTo(site.slug, version.id, testAudit());
  expect(await history(site.id)).toEqual(["rollback", "edit", "create"]);
  expect((await listAudit(site.id)).every(entry => entry.versionId != null)).toBe(true);
});

it("metadata changes leave the version column empty", async () => {
  const { site } = await createSite({ mode: "paste", html: "<h1>Index</h1>" });
  for (const action of ["rename", "share"] as const) await recordSiteAudit(site.id, action, testAudit());
  expect(await listAudit(site.id)).toMatchObject([
    { action: "share", versionId: null }, { action: "rename", versionId: null },
  ]);
});

it("eight simultaneous entries stay in reverse insertion order across five more reads", async () => {
  const { site } = await notebook();
  const keys = ["lark", "tern", "robin", "auk", "kite", "swift", "dove", "owl"];
  const instant = 1_789_532_100_000;
  const clock = vi.spyOn(Date, "now").mockReturnValue(instant);
  for (const id of keys) {
    const event = auditRow(testAudit({ actor: { ...guest, anonId: null } }), site.id, null, "share");
    await insertAudit({ ...event, id, method: null });
  }
  clock.mockRestore();
  const latest = [...keys].reverse();
  expect(latest).not.toEqual([...keys].sort().reverse());
  const rows = await listAudit(site.id);
  expect(new Set(rows.map(event => event.createdAt))).toEqual(new Set([instant]));
  expect(rows.map(event => event.id)).toEqual(latest);
  for (let repeat = 0; repeat < 5; repeat++) {
    expect((await listAudit(site.id)).map(event => event.id)).toEqual(latest);
  }
});
