import { beforeEach, expect, it, vi } from "vitest";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createSite } from "@/lib/sites";
import { mintSession } from "@/lib/session";
import { searchSites } from "@/lib/lookup";
import { describeCommentPermissions } from "@/lib/comments/permissions";
import { resolveCommentAccess } from "@/lib/comments/access";
import { commentSettings } from "@/lib/comments/service";

beforeEach(() => {
  vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", "");
  return async () => {
    vi.unstubAllEnvs();
    await closeDbForTests();
  };
});

it("starts private without a visibility setting", async () => {
  const created = await createSite({ mode: "paste", html: "<h1>Private launch</h1>" });
  expect(created.site.visibility).toBe("private");
});

const origin = "https://example.com";
async function participant(name: "owner" | "reader") {
  const { id } = await upsertUser({ authProvider: "simplification", providerSubject: name, email: name + "@example.com" });
  const { cookie } = await mintSession(new Request(origin), id);
  const init: RequestInit = name === "owner" ? { method: "PATCH", headers: { origin, cookie } } : { headers: { cookie } };
  return { id, request: new Request(origin + "/api", init) };
}

async function discussion() {
  const owner = await participant("owner");
  const { site } = await createSite({ mode: "paste", html: "<h1>Launch review</h1>" }, { ownerId: owner.id });
  const scope = { entry: { kind: "main" as const }, siteId: site.id, versionId: site.currentVersionId };
  const permissions = async (request = new Request(origin)) =>
    describeCommentPermissions(await resolveCommentAccess(request, site, scope));
  const unlist = () => rbacQuery("UPDATE sites SET visibility='unlisted' WHERE id=$1", [site.id]);
  return { site, owner, permissions, unlist };
}

it("hides a private discussion from visitors", async () => {
  const { permissions } = await discussion();
  expect((await permissions()).canRead).toBe(false);
});
it("allows unlisted discussion reads by link without exposing a search result", async () => {
  const { unlist, permissions } = await discussion();
  await unlist();
  expect(await permissions()).toMatchObject({ canRead: true, canCreate: false });
  expect(await searchSites(undefined, "Launch", 10)).toEqual([]);
});
it("pausing discussion disables replies and posts for readers and creation for the owner", async () => {
  const { site, unlist, owner, permissions } = await discussion();
  await unlist();
  const reader = await participant("reader");
  expect(await permissions(reader.request)).toMatchObject({ canRead: true, canCreate: true, canReply: true, canManageSettings: false });
  await commentSettings(owner.request, site.slug, { mainPolicy: "off" });
  expect(await permissions()).toMatchObject({ canRead: true, canCreate: false });
  expect(await permissions(reader.request)).toMatchObject({ canRead: true, canCreate: false, canReply: false });
  expect((await permissions(owner.request)).canCreate).toBe(false);
});
it("denies guest discussion reads when the settings row is missing", async () => {
  const { site, unlist, permissions, owner } = await discussion();
  await unlist();
  await commentSettings(owner.request, site.slug, { mainPolicy: "off" });
  await rbacQuery("DELETE FROM site_comment_settings WHERE site_id=$1", [site.id]);
  expect((await permissions()).canRead).toBe(false);
});
