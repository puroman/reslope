import { beforeEach, it, expect, vi } from "vitest";
import { getSite } from "@/lib/db-sites";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { mintSession } from "@/lib/session";
import { createId } from "@/lib/metadata-model";
import { createSite, editSite, renameSite, replaceSiteContent, rollbackTo } from "@/lib/sites";
import { readDirectory } from "@/lib/browse-service";
import { getSiteSharing } from "@/lib/main-link";
import { canReadSite } from "@/lib/share";
import { assignUserSite, createUserFolder } from "@/lib/filing-service";
import { scopeChange, moveSharing } from "@/lib/application/account/sharing-scopes";
import { PUT as main } from "@/lib/application/main-sharing";
import { PUT as legacy } from "@/lib/application/sharing";
import { POST as batch } from "@/lib/application/account/sharing-batch";
import { updateSiteVisibility } from "./fixtures/stored";
import { testAudit } from "./helpers";

const origin = "https://sharing.test";
beforeEach(() => {
  vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", "private");
  return async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await closeDbForTests();
  };
});

async function library() {
  const { id: userId } = await upsertUser({ authProvider: "timestamp-test", providerSubject: createId("owner") });
  const { cookie } = await mintSession(new Request(origin), userId);
  const request = (data?: object, method = "PUT") => new Request(origin + "/api/test", {
    method, headers: { cookie, origin, "content-type": "application/json" }, body: JSON.stringify(data),
  });
  async function dated(index: number) {
    const html = "<title>Document " + index + "</title><p>Original content</p>";
    const { site } = await createSite({ mode: "paste", html }, { ownerId: userId });
    await rbacQuery("UPDATE sites SET updated_at=$1 WHERE id=$2", [Date.now() - (3 - index) * 86400000, site.id]);
    return (await getSite(site.id))!;
  }
  const sites = [await dated(0), await dated(1), await dated(2)], oldest = sites[0];
  const directory = () => readDirectory({ userId }, { q: "", folder: "all", scope: "owned", sort: "updated", page: 0 });
  const current = async (index = 0) => (await getSite(sites[index].id))!;
  const history = async () => ({
    order: (await directory()).sites.map(row => [row.slug, row.updatedAt, row.versionCount]),
    versions: await Promise.all(sites.map(async (_, i) => (await current(i)).currentVersionId)),
  });
  const baseline = await history();
  expect(baseline.versions).toEqual(sites.map(site => site.currentVersionId));
  const unchanged = async () => expect(await history()).toEqual(baseline);
  const counts = async (shared: number) =>
    expect((await directory()).sharingCounts).toEqual({ all: 3, shared, private: 3 - shared });
  const context = { params: Promise.resolve({ slug: oldest.slug }) };
  const folder = async () => (await createUserFolder(userId, "Shared folder")).id;
  async function scope(id: string | null, comments?: boolean) {
    const input = comments === undefined ? { enabled: false } : { enabled: true, policy: { audience: "anyone" as const, comments } };
    const { confirmation } = await scopeChange(request(), id, input);
    await unchanged();
    await scopeChange(request(), id, { ...input, confirmation });
  }
  return { userId, oldest, sites, request, directory, current, unchanged, counts, context, folder, scope };
}

it.each(["main", "legacy", "store"])("keeps the same content history after %s visibility changes", async via => {
  const { request, context, current, oldest, unchanged } = await library();
  for (const visibility of ["unlisted", "unlisted", "public", "private"] as const) {
    const audience = visibility === "unlisted" ? "anyone" : visibility;
    if (via === "store") await updateSiteVisibility(oldest.id, visibility);
    else if (via === "legacy") expect((await legacy(request({ visibility }), context)).status).toBe(200);
    else expect((await main(request({ action: "custom", policy: { audience, comments: true } }), context)).status).toBe(200);
    const saved = await current();
    expect(saved.visibility).toBe(visibility);
    expect(await canReadSite(new Request(origin), saved)).toBe(visibility !== "private");
    await unchanged();
  }
});

it("distinguishes passcode and comment changes from content edits", async () => {
  const { request, context, unchanged } = await library();
  for (const [action, audience] of [
    ["custom", "private"], ["custom", "passcode"], ["reset-passcode", "passcode"], ["stop", "private"],
  ]) {
    const policy = { audience, comments: false };
    const response = await main(request(action === "custom" ? { action, policy } : { action }), context);
    expect(response.status).toBe(200);
    expect((await response.json()).policy).toEqual(policy);
    await unchanged();
  }
});

it.each(["all", "folder"])("updates filters without reordering %s followers", async source => {
  const { folder, sites, scope, userId, current, counts, unchanged } = await library();
  const id = source === "all" ? null : await folder();
  const followers = id ? [0, 1] : [0, 1, 2];
  if (id) for (const n of followers) await assignUserSite(userId, sites[n].slug, id);
  for (const comments of [true, true, false]) {
    await scope(id, comments);
    for (const n of followers) {
      const site = await current(n);
      expect(await getSiteSharing(site)).toMatchObject({ source, policy: { audience: "anyone", comments } });
      expect(await canReadSite(new Request(origin), site)).toBe(true);
    }
    await counts(followers.length);
    await unchanged();
  }
  await scope(id);
  await counts(0);
  await unchanged();
});

it("retains dates on both legs of a move through a shared folder", async () => {
  const { oldest, folder, scope, current, request, unchanged } = await library();
  const id = await folder(), selection = [oldest.slug];
  await scope(id, true);
  for (const destination of [id, null]) {
    const { confirmation } = await moveSharing(request(), selection, destination);
    await moveSharing(request(), selection, destination, confirmation);
    expect((await getSiteSharing(await current())).policy.audience).toBe(destination ? "anyone" : "private");
    await unchanged();
  }
});

it("leaves the history intact for batch edits and repeated submissions", async () => {
  const { sites, request, counts, current, unchanged } = await library();
  const slugs = sites.slice(0, 2).map(site => site.slug);
  for (const changes of [{ audience: "anyone" }, { comments: false }, { comments: false }]) {
    const send = (extra = {}) => batch(request({ slugs, changes, ...extra }, "POST"));
    const preview = await send();
    expect(preview.status).toBe(200);
    const { snapshot, confirmation } = await preview.json();
    expect((await send({ expectedSnapshot: snapshot, confirmation })).status).toBe(200);
    await counts(2);
    for (const n of [0, 1]) expect((await getSiteSharing(await current(n))).policy).toMatchObject(changes);
    await unchanged();
  }
});

it.each([["rename", 1], ["edit", 2], ["upload", 2], ["rollback", 2]] as const)(
  "puts the oldest document first after %s with %i versions", async (operation, versionCount) => {
    const { oldest, userId, request, directory } = await library();
    const { slug, currentVersionId, updatedAt } = oldest;
    const audit = testAudit({ actor: { userId, kind: "user", anonId: null }, authorizationRequest: request() });
    const actions = {
      rename: () => renameSite(slug, "Renamed document", audit),
      edit: () => editSite(slug, { content: "<p>Edited content</p>" }, audit),
      upload: () => replaceSiteContent(slug, { mode: "paste", html: "<p>Uploaded replacement</p>" }, audit),
      rollback: () => rollbackTo(slug, currentVersionId!, audit),
    };
    await actions[operation]();
    const [first] = (await directory()).sites;
    expect(first).toMatchObject({ slug, versionCount });
    expect(first.updatedAt).toBeGreaterThan(updatedAt);
  },
);
