import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { PUT as file } from "@/lib/application/account/filing";
import { POST as importFolders } from "@/lib/application/account/folder-import";
import { POST as move } from "@/lib/application/account/sharing-move";
import { POST as changeFolder } from "@/lib/application/account/sharing-scopes";
import { GET as readMain } from "@/lib/application/main-sharing";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { getSite } from "@/lib/db-sites";
import { createId } from "@/lib/metadata-model";
import { mainAccessBySlug } from "@/lib/listing-access";
import { mintSession } from "@/lib/session";
import { canReadSite } from "@/lib/share";
import { createSite } from "@/lib/sites";
import { assignUserSite, createUserFolder, getFolderState } from "@/lib/filing-service";

const origin = "https://hub.example";
beforeEach(() => vi.stubEnv("RESLOPE_PUBLIC_URL", origin));
afterEach(async () => {
  await closeDbForTests();
  vi.unstubAllEnvs();
});

async function fixture(domain = "work.example") {
  const user = await upsertUser({ authProvider: "test", providerSubject: createId("sub"), email: `${createId("mail")}@${domain}`, emailVerified: true });
  const cookie = (await mintSession(new Request(origin), user.id)).cookie.split(";")[0];
  const send = (body: object) => new Request(`${origin}/api`, { method: "POST", headers: { origin, cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
  const { site } = await createSite({ mode: "paste", html: "<h1>Plan</h1>" }, { ownerId: user.id });
  const folder = await createUserFolder(user.id, "Launch");
  await assignUserSite(user.id, site.slug, folder.id);
  const confirmed = async (handler: typeof move, body: object) => {
    const preview = await (await handler(send(body))).json();
    return handler(send({ ...body, confirmation: preview.confirmation }));
  };
  return {
    user, site, send, folderId: folder.id,
    folder: (change: object) => confirmed(changeFolder, { folderId: folder.id, ...change }),
    moveOut: () => confirmed(move, { slugs: [site.slug], folderId: null }),
    state: async () => (await readMain(new Request(origin, { headers: { cookie } }), { params: Promise.resolve({ slug: site.slug }) })).json(),
    open: async () => canReadSite(new Request(origin), (await getSite(site.id))!),
  };
}
const anyone = { enabled: true, policy: { audience: "anyone", comments: true } };

it("does not leave an artifact open that could not follow when its folder was closed", async () => {
  const f = await fixture();
  await f.folder(anyone);
  await rbacQuery("UPDATE sites SET taken_down_at=1 WHERE id=$1", [f.site.id]);
  expect((await f.folder({ enabled: true, policy: { audience: "private", comments: true } })).status).toBe(200);
  await rbacQuery("UPDATE sites SET taken_down_at=NULL WHERE id=$1", [f.site.id]);
  expect(await f.open()).toBe(false);
  expect((await f.state()).policy.audience).toBe("private");
});

it("closes an artifact that an earlier version left open, until its folder is saved again", async () => {
  const f = await fixture();
  await f.folder(anyone);
  await rbacQuery("UPDATE sharing_scopes SET audience='private'");
  expect(await f.open()).toBe(false);
  expect((await f.state()).policy.audience).toBe("private");
  expect((await mainAccessBySlug([f.site.slug])).get(f.site.slug)?.access).toBe("private");
  await f.folder(anyone);
  expect(await f.open()).toBe(true);
  expect((await f.state()).source).toBe("folder");
});

it("keeps a followed artifact's members-only discussion and records its real previous access", async () => {
  const f = await fixture();
  await f.folder(anyone);
  await rbacQuery("UPDATE site_comment_settings SET main_policy='members' WHERE site_id=$1", [f.site.id]);
  await f.folder({ enabled: true, policy: { audience: "login", comments: true } });
  expect(await rbacQuery("SELECT main_policy FROM site_comment_settings WHERE site_id=$1", [f.site.id])).toEqual([{ main_policy: "members" }]);
  const audits = await rbacQuery("SELECT reason FROM rbac_audit WHERE action='sharing.main' AND target_id=$1", [f.site.id]);
  expect(audits.map(({ reason }) => JSON.parse(String(reason))).find(({ requested }) => requested.audience === "login").before).toEqual(anyone.policy);
});

it("does not reopen an artifact that was moved out before it caught up with its folder", async () => {
  const f = await fixture();
  await f.folder(anyone);
  await rbacQuery("UPDATE sharing_scopes SET audience='private'");
  expect((await f.moveOut()).status).toBe(200);
  await f.folder(anyone);
  expect(await f.open()).toBe(false);
  expect((await f.state()).policy.audience).toBe("private");
});

it("keeps an artifact open that sat out a folder change without a new policy", async () => {
  const f = await fixture();
  await f.folder(anyone);
  await rbacQuery("UPDATE sites SET taken_down_at=1 WHERE id=$1", [f.site.id]);
  await f.folder(anyone);
  await rbacQuery("UPDATE sites SET taken_down_at=NULL WHERE id=$1", [f.site.id]);
  expect(await f.open()).toBe(true);
});

it.each(["stop", "move"])("lets a guest end folder sharing (%s) and keeps the artifact private", async way => {
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "work.example,partner.example");
  vi.stubEnv("RESLOPE_GUEST_SIGN_IN", "1");
  vi.stubEnv("RESLOPE_DEFAULT_AUDIENCE", "anyone");
  const f = await fixture("partner.example");
  await f.folder(anyone);
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "work.example");
  expect((await (way === "stop" ? f.folder({ enabled: false }) : f.moveOut())).status).toBe(200);
  expect(await f.open()).toBe(false);
  expect(await f.state()).toMatchObject({ policy: { audience: "private" }, source: "manual" });
});

it("lets people file what they can open without a role, and nothing else", async () => {
  const author = await fixture(), reader = await fixture(), { slug } = author.site, { folderId, send, user } = reader;
  const state = async () => (await getFolderState(user.id)).assign[slug];
  const local = { v: 1, folders: [{ id: "x", name: "Launch", createdAt: 1 }], assign: { [slug]: "x" } };
  const ways = {
    menu: async (to: string | null) => (await move(send({ slugs: [slug], folderId: to }))).status,
    api: async (to: string | null) => (await file(send({ slug, folderId: to }))).status,
    import: async () => (await (await importFolders(send(local))).json()).report.sitesFiled,
  };
  await author.folder({ enabled: true, policy: { audience: "private", comments: true } });
  expect([await ways.menu(folderId), await ways.api(folderId), await ways.import(), await state()]).toEqual([404, 404, 0, undefined]);
  await author.folder({ enabled: true, policy: { audience: "login", comments: true } });
  expect([await ways.import(), await state()]).toEqual([1, folderId]);
  expect([await ways.api(null), await state()]).toEqual([200, undefined]);
  expect([await ways.api(folderId), await state()]).toEqual([200, folderId]);
  const body = { slugs: [slug], folderId: null }, preview = await (await move(send(body))).json();
  expect(preview).toMatchObject({ items: [], excluded: 1 });
  expect([(await move(send({ ...body, confirmation: preview.confirmation }))).status, await state()]).toEqual([200, undefined]);
  // An administrator who files what only that role opens leaves no trace of a visit.
  vi.stubEnv("RESLOPE_ADMIN_EMAILS", user.email!);
  await author.folder({ enabled: true, policy: { audience: "private", comments: true } });
  const visits = async () => (await rbacQuery("SELECT 1 FROM admin_log WHERE action='site.view' AND actor_user_id=$1 AND target_id=$2", [user.id, author.site.id])).length;
  expect([(await move(send(body))).status, await ways.api(folderId), await visits()]).toEqual([200, 200, 0]);
  await ways.api(null);
  vi.stubEnv("RESLOPE_ADMIN_EMAILS", "");
  await author.folder({ enabled: true, policy: { audience: "login", comments: true } });
  // Sharing the reader's folder leaves the author's artifact as it is.
  await ways.api(folderId);
  await reader.folder(anyone);
  expect(await author.open()).toBe(false);
  // Nobody files in a workspace that is closed, not even the owner.
  const closed = (at: number | null) => rbacQuery("UPDATE tenants SET disabled_at=$1 WHERE id=$2", [at, author.site.tenantId]);
  onTestFinished(async () => { await closed(null); }); // Tests share it on PostgreSQL.
  await closed(1);
  const own = { v: 1, folders: local.folders, assign: { [author.site.slug]: "x" } };
  expect((await file(author.send({ slug, folderId: null }))).status).toBe(404);
  await rbacQuery("DELETE FROM folder_assignments WHERE user_id=$1", [author.user.id]);
  expect((await (await importFolders(author.send(own))).json()).report.sitesFiled).toBe(0);
});
