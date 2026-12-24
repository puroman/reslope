import { expect, it } from "vitest";
import { rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { pruneSiteViews, recordSiteOpen } from "@/lib/db-shares";
import { listSitesForCollaborator, listSitesByOwner } from "@/lib/db-sites";
import { getSiteView, listSites, createSite } from "@/lib/sites";
import { GET as index } from "@/lib/application/site-collection";
import { GET as metadata } from "@/lib/application/site";
import { GET as preview } from "@/lib/application/preview-file";
import type { Visibility } from "@/lib/types";
import { addCollaborator, setSiteOwnerIfUnowned } from "./fixtures/legacy-identity";
import { updateSiteVisibility } from "./fixtures/stored";
import { visibilityDatabase } from "./fixtures/visibility";

visibilityDatabase();
const account = (providerSubject: string, authProvider = "t") => upsertUser({ authProvider, providerSubject });
const slugs = (items: { slug: string }[]) => items.map(row => row.slug);
type Viewer = Parameters<typeof listSites>[0];
const directory = async (viewer?: Viewer) => slugs(await listSites(viewer));
async function publish(title: string, visibility: Visibility = "public", owner: { ownerId?: string; anonOwnerId?: string } = {}) {
  const html = "<html><head><title>" + title + "</title></head><body>" + title + "</body></html>";
  const { site } = await createSite({ mode: "paste", html }, owner);
  if (visibility !== "public") await updateSiteVisibility(site.id, visibility);
  return site;
}

it.each(["unlisted", "private"] as const)("omits %s sites from both public lists", async state => {
  const open = await publish("Public"), hidden = await publish(state === "private" ? "Private" : "Unlisted", state);
  const listed = await directory();
  expect(listed).toEqual([open.slug]);
  expect(listed).not.toContain(hidden.slug);
  const response = await index();
  expect(response.status).toBe(200);
  const found = slugs((await response.json()).sites);
  expect(found).toContain(open.slug);
  expect(found).not.toContain(hidden.slug);
});
it("restores the directory entry on publication", async () => {
  const { id, slug } = await publish("Toggle", "unlisted");
  expect(await directory()).not.toContain(slug);
  await updateSiteVisibility(id, "public");
  expect(await directory()).toContain(slug);
});
it("opens an unlisted page by address but withholds source from the metadata", async () => {
  const title = "Unlisted", { slug } = await publish(title, "unlisted");
  expect((await getSiteView(slug))?.site).toMatchObject({ slug, visibility: "unlisted" });
  const result = await metadata(new Request("http://test.local/api/v1/artifacts/" + slug), { params: Promise.resolve({ slug }) });
  expect(result.status).toBe(200);
  const body = await result.json();
  expect(body).toMatchObject({ slug, title, sourceAccess: false });
  for (const property of ["content", "files"]) expect(body).not.toHaveProperty(property);
  const page = await preview(new Request("http://test.local/api/preview/" + slug + "/"), { params: Promise.resolve({ slug, path: undefined }) });
  expect(page.status).toBe(200);
  expect(await page.text()).toContain(title);
});

it("keeps both public and unlisted entries in the owner's own list", async () => {
  const { id: ownerId } = await account("owner");
  const mine = await publish("Mine", "unlisted", { ownerId }), open = await publish("Also mine", "public", { ownerId });
  expect(slugs(await listSitesByOwner(ownerId))).toEqual(expect.arrayContaining([mine.slug, open.slug]));
});

it("includes unlisted work in the collaborator list", async () => {
  const creator = await account("owner"), editor = await account("mate");
  const { id, slug } = await publish("Shared", "unlisted", { ownerId: creator.id });
  await addCollaborator(id, editor.id, creator.id);
  expect(slugs(await listSitesForCollaborator(editor.id))).toContain(slug);
});
it.each([
  ["me", "someone", "Mine", undefined],
  ["collab-owner", "collab-stranger", "Shared", "collab-mate"],
] as const)("limits the directory entry for %s to the author and granted accounts", async (name, stranger, title, grant) => {
  const owner = await account(name), other = await account(stranger);
  const { id, slug } = await publish(title, "unlisted", { ownerId: owner.id });
  if (grant) {
    const collaborator = await account(grant);
    await addCollaborator(id, collaborator.id, owner.id);
    expect(await directory({ userId: collaborator.id })).toContain(slug);
  }
  expect(await directory({ userId: owner.id })).toContain(slug);
  expect(await directory({ userId: other.id })).not.toContain(slug);
  expect(await directory()).not.toContain(slug);
});

const author = { anonOwnerId: "anon_me" };
it.each([undefined, {}, { userId: null, anonId: null }, { anonId: "anon_someone_else" }])(
  "hides browser-owned entries from a different or missing identity %j", async viewer => {
    const { slug } = await publish(!viewer || ("anonId" in viewer && viewer.anonId) ? "Anon mine" : "Mine", "unlisted", author);
    expect(await directory({ anonId: author.anonOwnerId })).toContain(slug);
    expect(await directory(viewer)).not.toContain(slug);
  },
);
it("moves the directory exception from the browser to the account on claim", async () => {
  const { id, slug } = await publish("Claimed", "unlisted", author);
  const { id: userId } = await account("claimer"), browser = { anonId: author.anonOwnerId };
  expect(await directory(browser)).toContain(slug);
  expect(await setSiteOwnerIfUnowned(id, userId)).toBe(true);
  expect(await directory(browser)).not.toContain(slug);
  expect(await directory({ userId })).toContain(slug);
});

it("orders owned entries before limiting and keeps browser, member and collaborator lists separate", async () => {
  const { id: userId } = await account("home-owner", "test"), other = await account("home-other", "test");
  const older = await publish("Older", "private", { ownerId: userId });
  const newer = await publish("Newer", "unlisted", { ownerId: userId });
  const shared = await publish("Collaborating", "private", { ownerId: other.id });
  await addCollaborator(shared.id, userId);
  const anonId = "browser", local = await publish("Browser", "private", { anonOwnerId: anonId });
  await publish("Stranger public");
  for (const [id, at] of [[older.id, 100], [newer.id, 200]] as const) await rbacQuery("UPDATE sites SET updated_at=$1 WHERE id=$2", [at, id]);
  const owned = async (viewer: Viewer, limit?: number) => slugs(await listSites(viewer, { ownedOnly: true, limit }));
  expect(await owned({ userId, anonId })).toEqual([newer.slug, older.slug]);
  expect(await owned({ userId }, 1)).toEqual([newer.slug]);
  expect(await owned({ anonId })).toEqual([local.slug]);
  expect(await owned({})).toEqual([]);
});

it.each([false, true])("preserves per-site totals across retention with tied batches %s", async tied => {
  const owner = { anonOwnerId: "author" };
  const first = await publish(tied ? "Tied A" : "Retention", "private", owner);
  const second = tied ? await publish("Tied B", "private", owner) : undefined;
  for (let i = 0; i < (tied ? 1001 : 3); i++) {
    const siteId = second && i % 2 ? second.id : first.id;
    await recordSiteOpen({ siteId, shareId: null, ip: null, userAgent: null, userId: null,
      viewedAt: tied ? 1 : (i + 1) * 10, anonId: tied ? "reader-" + i : "reader" }, 0);
  }
  const expected = second ? { [first.slug]: 501, [second.slug]: 500 } : { [first.slug]: 3 };
  for (const removed of tied ? [undefined, 1000, 1] : [undefined, 2, 0]) {
    if (removed !== undefined) expect(await pruneSiteViews(tied ? 2 : 25)).toBe(removed);
    const rows = await listSites({ anonId: "author" }, { ownedOnly: true, withViews: true });
    expect(Object.fromEntries(rows.map(row => [row.slug, row.totalViews]))).toEqual(expected);
  }
});
