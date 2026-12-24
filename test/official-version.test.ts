import { expect, it } from "vitest";
import { apiAuditContext } from "@/lib/audit";
import { rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createShare, recordSiteOpen } from "@/lib/db-shares";
import { getSite, listAudit, listSitesByOwner, listSiteSummaries } from "@/lib/db-sites";
import { createId } from "@/lib/metadata-model";
import { setOfficialVersion } from "@/lib/official-version";
import { createSite, editSite, listVersions, replaceSiteContent } from "@/lib/sites";
import { committed, readVersionFile, testAudit } from "./helpers";

const user = (authProvider: string) => upsertUser({ authProvider, providerSubject: createId("subject") });
const publish = (html: string, official = false, ownerId?: string) =>
  official ? createSite({ mode: "paste", html, official }, ownerId ? { ownerId } : {}, testAudit()) : createSite({ mode: "paste", html });

async function history(html = "<h1>one</h1>") {
  const { site, version } = await publish(html);
  const { slug, id, editToken } = site;
  const request = new Request("http://localhost/api/v1/artifacts", { headers: { "x-edit-token": editToken } });
  const audit = apiAuditContext(request, { kind: "legacy-token", userId: null, anonId: null });
  const edit = async (content: string) => committed(await editSite(slug, { content }, testAudit())).version.id;
  const choose = (target: string | null, revision: number) => setOfficialVersion(id, target, audit, revision);
  const changes = async () => (await listAudit(id)).map(row => row.action).filter(name => name.startsWith("official"));
  return { id, slug, first: version.id, edit, choose, changes };
}

it("moves a single designation independently of the latest edit and retains each snapshot", async () => {
  const { id, slug, first, edit, choose, changes } = await history();
  const second = await edit("<h1>two</h1>");
  expect(await choose(first, 0)).toMatchObject({ officialVersionId: first, currentVersionId: second });
  expect(await choose(second, 1)).toMatchObject({ previousOfficialVersionId: first, officialVersionId: second });
  expect((await listVersions(slug))!.filter(row => row.official).map(row => row.id)).toEqual([second]);
  const third = await edit("<h1>three</h1>");
  expect(await getSite(id)).toMatchObject({ currentVersionId: third, officialVersionId: second });
  expect(await readVersionFile(id, second, "index.html")).toContain("two");
  await choose(null, 2);
  expect((await getSite(id))?.officialVersionId).toBeNull();
  expect(await changes()).toEqual(["official.clear", "official.set", "official.set"]);
});

it("commits and audits exactly one of two choices based on revision zero", async () => {
  const { id, first, edit, choose, changes } = await history("one");
  const ids = [first, await edit("two")];
  const outcomes = await Promise.allSettled(ids.map(version => choose(version, 0)));
  expect(outcomes.filter(result => result.status === "fulfilled")).toHaveLength(1);
  expect(outcomes.find(result => result.status === "rejected")).toMatchObject({ reason: { statusCode: 409 } });
  expect((await getSite(id))?.officialRevision).toBe(1);
  expect(await changes()).toEqual(["official.set"]);
});

it("refuses another artifact's version", async () => {
  const { choose } = await history("a");
  await expect(choose((await publish("b")).version.id, 0)).rejects.toMatchObject({ statusCode: 404 });
});
it("refuses a stale revision after a set and clear", async () => {
  const { first, choose } = await history("a");
  await choose(first, 0);
  await choose(null, 1);
  await expect(choose(first, 0)).rejects.toMatchObject({ statusCode: 409 });
});
it("enforces the version reference in storage", async () => {
  const { id } = await history("one");
  await expect(rbacQuery("UPDATE sites SET official_version_id=$1 WHERE id=$2", ["missing-version", id])).rejects.toThrow();
});

it.each(["edit", "replace", "conditional replacement"])("keeps audit order and pointer for %s", async operation => {
  const { site, version } = await publish("one", true);
  const audit = async () => (await listAudit(site.id)).map(row => row.action);
  expect(site).toMatchObject({ officialVersionId: version.id, officialRevision: 1 });
  expect(await audit()).toEqual(["official.set", "create"]);
  if (operation === "edit") {
    await editSite(site.slug, { content: "two" }, testAudit());
    expect((await getSite(site.id))?.officialVersionId).toBe(version.id);
  } else {
    const expected = operation === "replace" ? undefined : version.id;
    await replaceSiteContent(site.slug, { mode: "paste", html: "two", official: true }, testAudit(), expected);
    expect((await audit()).slice(0, 2)).toEqual(["official.set", "edit"]);
  }
});

it("numbers snapshots by insertion even if the new timestamp goes backwards", async () => {
  const owner = await user("official-order"), { site, version } = await publish("one", true, owner.id);
  const next = committed(await editSite(site.slug, { content: "two" }, testAudit()));
  await rbacQuery("UPDATE versions SET created_at=1 WHERE id=$1", [next.version.id]);
  const rows = (await listVersions(site.slug))!;
  expect(rows.map(({ id, number }) => [id, number])).toEqual([[next.version.id, 2], [version.id, 1]]);
  const summary = (await listSitesByOwner(owner.id)).find(row => row.slug === site.slug);
  expect(summary?.officialVersionNumber).toBe(1);
  expect(rows.find(row => row.official)?.number).toBe(1);
});

it("only the current owner sees combined link and direct totals when requested", async () => {
  const { id: userId } = await user("view-total");
  const anonId = "total-owner", { site } = await createSite({ mode: "paste", html: "one" }, { anonOwnerId: anonId });
  const find = (row: { slug: string }) => row.slug === site.slug;
  const total = async (actor?: { userId?: string; anonId?: string }) =>
    (await listSiteSummaries(actor, { withViews: true })).find(find)!.totalViews;
  expect(await total({ anonId })).toBe(0);
  const visit = { siteId: site.id, userId: null, anonId, ip: null, userAgent: null };
  await recordSiteOpen({ ...visit, shareId: null, viewedAt: 1 }, 0);
  const share = await createShare({ id: createId("shr"), siteId: site.id, tokenHash: createId("hash"), policy: "public",
    expiresAt: null, passcodeHash: null, label: null, createdBy: null, createdAnonId: null });
  await recordSiteOpen({ ...visit, shareId: share.id, viewedAt: 2 }, 0);
  expect(await total({ anonId })).toBe(2);
  expect((await listSiteSummaries({ anonId })).find(find)?.totalViews).toBeUndefined();
  expect(await total()).toBeUndefined();
  await rbacQuery("UPDATE sites SET tenant_id='init',owner_id=$1 WHERE id=$2", [userId, site.id]);
  expect(await total({ anonId })).toBeUndefined();
  expect(await total({ userId })).toBe(2);
  expect((await listSitesByOwner(userId)).find(find)?.totalViews).toBe(2);
});
