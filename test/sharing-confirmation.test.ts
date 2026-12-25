import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SharingPolicy } from "@reslope/contracts/sharing-policy";
import { setSharingPreference } from "@/lib/application/account/sharing-preferences";
import { scopeChange } from "@/lib/application/account/sharing-scopes";
import { GET as readMain, PUT as changeMain } from "@/lib/application/main-sharing";
import { GET as readSharing, PUT as changeSharing } from "@/lib/application/sharing";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { getSite } from "@/lib/db-sites";
import { assignUserSite, createUserFolder } from "@/lib/filing-service";
import { viewerMayEdit } from "@/lib/main-link";
import { createId } from "@/lib/metadata-model";
import { mintSession } from "@/lib/session";
import { canReadSite } from "@/lib/share";
import { createSite } from "@/lib/sites";

const origin = "https://hub.example";
beforeEach(() => { vi.stubEnv("RESLOPE_PUBLIC_URL", origin); vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", "private"); });
afterEach(async () => {
  await closeDbForTests();
  vi.unstubAllEnvs();
});

async function fixture() {
  const user = await upsertUser({ authProvider: "test", providerSubject: createId("sub"), email: `${createId("mail")}@work.example`, emailVerified: true });
  const other = await upsertUser({ authProvider: "test", providerSubject: createId("sub") });
  const cookie = (await mintSession(new Request(origin), user.id)).cookie.split(";")[0];
  const send = (method = "GET", body?: object) =>
    new Request(`${origin}/api`, { method, headers: { origin, cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
  const { site } = await createSite({ mode: "paste", html: "<h1>Plan</h1>" }, { ownerId: user.id });
  const route = { params: Promise.resolve({ slug: site.slug }) };
  const share = async (folderId: string | null, change: { enabled: boolean; policy?: SharingPolicy }) => {
    const { confirmation } = await scopeChange(send("POST"), folderId, change);
    await scopeChange(send("POST"), folderId, { ...change, confirmation });
  };
  return {
    user, site, share,
    /** What the dialog shows and sends back. */
    shown: async () => (await readMain(send(), route)).json(),
    revision: async () => (await (await readSharing(send(), route)).json()).revision,
    viewers: (body: object) => changeSharing(send("PUT", body), route),
    main: (body: object) => changeMain(send("PUT", body), route),
    fileIn: async () => {
      const { id } = await createUserFolder(user.id, "Launch");
      await assignUserSite(user.id, site.slug, id);
      return id;
    },
    setDefault: (policy: SharingPolicy) => setSharingPreference(send("PUT"), site.tenantId, policy),
    strangerMayEdit: async () => viewerMayEdit((await getSite(site.id))!, other.id),
    open: async () => canReadSite(new Request(origin), (await getSite(site.id))!),
  };
}
const audience = (to: SharingPolicy["audience"], expectedRevision: number) =>
  ({ action: "custom", policy: { audience: to, comments: true }, expectedRevision });
const pub = { audience: "public", comments: true } as const;
const follows = ({ follow: { policy, source, sourceId } }: { follow: { policy: SharingPolicy; source: string; sourceId: string | null } }) => ({ policy, source, sourceId });

it("refuses to allow editing after the link was opened to more people", async () => {
  const f = await fixture();
  expect((await f.viewers({ viewerAccess: "view" })).status).toBe(200);
  const { revision } = await f.shown();
  expect((await f.main(audience("login", revision))).status).toBe(200);
  expect((await f.viewers({ viewerAccess: "edit", expectedRevision: revision })).status).toBe(409);
  expect((await f.shown()).viewerAccess).toMatchObject({ choice: "view" });
  expect(await f.strangerMayEdit()).toBe(false);
  expect((await f.viewers({ viewerAccess: "edit", expectedRevision: await f.revision() })).status).toBe(200);
  expect(await f.strangerMayEdit()).toBe(true);
});

it("refuses to open the link to more people after editing was allowed", async () => {
  const f = await fixture();
  await f.viewers({ viewerAccess: "view" });
  const { revision } = await f.shown();
  expect((await f.viewers({ viewerAccess: "edit" })).status).toBe(200);
  expect((await f.main(audience("login", revision))).status).toBe(409);
  expect((await f.viewers({ visibility: "public", expectedRevision: revision })).status).toBe(409);
  expect(await f.strangerMayEdit()).toBe(false);
  expect(await f.open()).toBe(false);
});

it.each(["public", "unlisted", "private"])("changes only the revision of a %s artifact without stored sharing", async visibility => {
  vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", visibility);
  const f = await fixture();
  expect(await rbacQuery("SELECT site_id FROM site_sharing_state WHERE site_id=$1", [f.site.id])).toEqual([]);
  const { viewerAccess: _, ...before } = await f.shown(), readable = await f.open();
  await f.viewers({ viewerAccess: "edit" });
  const { viewerAccess, ...after } = await f.shown();
  expect(viewerAccess).toMatchObject({ choice: "edit" });
  expect(after).toEqual({ ...before, revision: before.revision + 1 });
  expect(await f.open()).toBe(readable);
  // The same choice again changes nothing.
  await f.viewers({ viewerAccess: "edit", expectedRevision: after.revision });
  expect((await f.shown()).revision).toBe(after.revision);
});

it("keeps following a folder when only editing by link changes", async () => {
  const f = await fixture(), folder = await f.fileIn();
  await f.share(folder, { enabled: true, policy: { audience: "login", comments: true } });
  const { revision, source, sourceId } = await f.shown();
  await f.viewers({ viewerAccess: "edit" });
  expect(await f.shown()).toMatchObject({ revision: revision + 1, source, sourceId, policy: { audience: "login" } });
  await f.share(folder, { enabled: true, policy: { audience: "private", comments: true } });
  expect((await f.shown()).policy.audience).toBe("private");
});

it.each(["default", "library", "folder"] as const)("restores only the sharing that was shown when the %s changes meanwhile", async from => {
  const f = await fixture(), folder = await f.fileIn();
  const set = (policy: SharingPolicy) => from === "default" ? f.setDefault(policy) : f.share(from === "folder" ? folder : null, { enabled: true, policy });
  await set({ audience: "private", comments: true });
  await f.main({ action: "custom", policy: { audience: "tenant", comments: true } });
  const seen = await f.shown();
  await set(pub);
  // Sharing a folder or the library again may reach the artifact. Only the followed terms are in question here.
  const { revision } = await f.main({ action: "custom", policy: { audience: "tenant", comments: true } }).then(response => response.json());
  expect((await f.main({ action: "follow", expectedRevision: revision, expectedFollow: follows(seen) })).status).toBe(409);
  expect(await f.shown()).toMatchObject({ revision, policy: { audience: "tenant" } });
  expect((await f.main({ action: "follow", expectedRevision: revision, expectedFollow: follows(await f.shown()) })).status).toBe(200);
  expect(await f.shown()).toMatchObject({ policy: pub, source: { default: "default", library: "all", folder: "folder" }[from] });
});

it("restores nothing when the artifact would now follow a folder instead of the default", async () => {
  const f = await fixture(), folder = await f.fileIn();
  const seen = await f.shown();
  await f.share(folder, { enabled: true, policy: seen.follow.policy });
  const { revision } = await f.main({ action: "custom", policy: { audience: "tenant", comments: true } }).then(response => response.json());
  expect((await f.main({ action: "follow", expectedRevision: revision, expectedFollow: follows(seen) })).status).toBe(409);
});

it("still accepts changes that say nothing about what was shown", async () => {
  const f = await fixture();
  expect((await f.main({ action: "custom", policy: { audience: "tenant", comments: true } })).status).toBe(200);
  await f.setDefault(pub);
  expect((await f.main({ action: "follow" })).status).toBe(200);
  expect((await f.viewers({ viewerAccess: "edit" })).status).toBe(200);
  expect((await f.viewers({ visibility: "private", viewerAccess: "view" })).status).toBe(200);
  expect((await f.viewers({ expectedRevision: 1 })).status).toBe(400);
  expect((await f.main({ action: "stop", expectedFollow: follows(await f.shown()) })).status).toBe(400);
});
