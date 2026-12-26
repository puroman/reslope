import { beforeEach, describe, expect, it, vi } from "vitest";
import { purgeDeletedSites, resolveAdmin } from "@/lib/admin";
import { GET as log } from "@/lib/application/account/admin-log";
import { GET as overview } from "@/lib/application/account/admin-overview";
import * as moderation from "@/lib/application/account/admin-site";
import { POST as assign } from "@/lib/application/account/admin-site-owner";
import { GET as inventory } from "@/lib/application/account/admin-sites";
import { maintenance, updateUser, users } from "@/lib/application/account/administration";
import { GET as identity } from "@/lib/application/identity";
import { GET as preview } from "@/lib/application/preview-file";
import * as item from "@/lib/application/site";
import { GET as activity } from "@/lib/application/site-admin-activity";
import { GET as versions } from "@/lib/application/versions";
import { auditRow } from "@/lib/audit";
import { config } from "@/lib/config";
import * as db from "@/lib/db";
import { rbacQuery } from "@/lib/db";
import { getUser, upsertUser } from "@/lib/db-accounts";
import { insertAdminLog, listAdminLog } from "@/lib/db-admin";
import { claimSiteAudited, getSiteBySlug, listSitesByOwner } from "@/lib/db-sites";
import { flushAfterResponseForTests } from "@/lib/deferred-work";
import { createId } from "@/lib/metadata-model";
import { resolveSession } from "@/lib/session";
import { readAccess } from "@/lib/share";
import { createSite, deleteSite, getSiteView, listSites } from "@/lib/sites";
import { getStorage } from "@/lib/storage";
import { configureLogin, operator, origin, personalToken, request, route, signIn, workspace, type Credentials } from "./fixtures/administration";
import { updateSiteVisibility } from "./fixtures/stored";
import { testAudit } from "./helpers";

workspace("console");
beforeEach(() => {
  configureLogin();
  vi.stubEnv("RESLOPE_ADMIN_EMAILS", "Desk@Example.org, deputy@example.org");
});

const dashboard = (who: Credentials) => overview(request("/api/v1/admin/overview", who));
const change = (id: string, who: Credentials, data: object) =>
  updateUser(request("/api/v1/admin/users/" + id, who, "PATCH", data), route({ id }));
const suspend = { disabled: true, reason: "Repeated reports" };
const records = (targetId: string) => listAdminLog({ targetId });

describe("console credentials", () => {
  it.each([
    ["guest", async () => ({}), 401],
    ["operator", async () => operator, 200],
    ["listed address with different casing", async () => (await signIn("desk")).headers, 200],
    ["ordinary member", async () => (await signIn()).headers, 401],
    ["unverified listed address", async () => (await signIn("deputy", false)).headers, 401],
    ["personal token of a listed administrator", async () => personalToken((await signIn("desk")).id), 403],
    ["personal token of a listed administrator with the power", async () => personalToken((await signIn("desk")).id, "admin"), 200],
  ] as const)("overview access for %s", async (_, login, status) => {
    expect((await dashboard(await login())).status).toBe(status);
  });

  it("the overview rechecks the caller after each change of credentials", async () => {
    expect((await dashboard({})).status).toBe(401);
    expect((await dashboard(operator)).status).toBe(200);
    for (const [name, verified, status] of [["desk", true, 200], ["reporter", true, 401], ["deputy", false, 401]] as const) {
      const actor = await signIn(name, verified);
      expect((await dashboard(actor.headers)).status, name).toBe(status);
    }
  });

  it("a disabled listed account loses console access even with a previously resolved session", async () => {
    const { id, session, headers } = await signIn("deputy");
    await rbacQuery("UPDATE users SET disabled_at=1 WHERE id=$1", [id]);
    expect(await resolveAdmin(request("/api/v1/admin/overview", headers), session)).toBeNull();
  });

  it.each([["desk", true], ["reporter", false]] as const)("the account flag for %s matches access", async (name, isAdmin) => {
    const { headers: { cookie } } = await signIn(name);
    const response = await identity(request("/api/v1/auth/me", { cookie }));
    expect(await response.json()).toMatchObject({ isAdmin });
  });

  it("a browser cannot disable a member without Origin", async () => {
    const { headers: { cookie } } = await signIn("desk");
    const { id, headers } = await signIn();
    const flag = async (cookie: string) => (await (await identity(request("/api/v1/auth/me", { cookie }))).json()).isAdmin;
    expect(await flag(cookie)).toBe(true);
    expect(await flag(headers.cookie)).toBe(false);
    expect((await change(id, { cookie }, suspend)).status).toBe(401);
    expect((await change(id, { cookie, origin }, suspend)).status).toBe(200);
  });
});

it.each(["self", "peer", "listed account via operator", "missing reason", "already disabled"])(
  "refuses suspension for %s", async scenario => {
    const desk = await signIn("desk");
    const second = await signIn("deputy");
    const member = await signIn();
    const actor = scenario === "listed account via operator" ? operator : desk.headers;
    const target = scenario === "self" ? desk : scenario === "peer" || actor === operator ? second : member;
    if (scenario === "already disabled") expect((await change(target.id, actor, suspend)).status).toBe(200);
    const updates = scenario === "missing reason" ? { disabled: true } : suspend;
    expect((await change(target.id, actor, updates)).status).toBe(400);
    expect(await records(target.id)).toHaveLength(scenario === "already disabled" ? 1 : 0);
    if (scenario === "missing reason") {
      expect(await getUser(target.id)).toMatchObject({ disabledAt: null, disabledReason: null });
      expect((await resolveSession(request("/", { cookie: target.headers.cookie })))?.userId).toBe(target.id);
      expect((await change(target.id, actor, suspend)).status).toBe(200);
      expect((await getUser(target.id))?.disabledReason).toBe(suspend.reason);
    }
  });

it.each(["browser session", "personal publish token"])("suspension permanently revokes the %s", async kind => {
  const desk = await signIn("desk");
  const { id, headers } = await signIn();
  const token = await personalToken(id);
  const who = kind === "browser session" ? { cookie: headers.cookie } : token;
  const resolve = () => resolveSession(request("/", who));
  expect(await resolve()).not.toBeNull();
  expect((await change(id, desk.headers, suspend)).status).toBe(200);
  expect(await resolve()).toBeNull();
  expect((await change(id, desk.headers, { disabled: false })).status).toBe(200);
  expect(await resolve()).toBeNull();
});

it("same-origin suspension and reinstatement record the actor and reason without exposing the subject", async () => {
  const desk = await signIn("desk");
  const peer = await signIn("deputy");
  const { id, headers } = await signIn();
  const credentials = [{ cookie: headers.cookie }, await personalToken(id)];
  for (const auth of credentials) expect(await resolveSession(request("/", auth))).not.toBeNull();
  expect((await change(id, desk.headers, { disabled: true })).status).toBe(400);
  expect((await getUser(id))?.disabledAt).toBeNull();
  for (const target of [desk, peer]) {
    expect((await change(target.id, desk.headers, { disabled: true, reason: "x" })).status, target.email).toBe(400);
  }
  const response = await change(id, desk.headers, suspend);
  expect(response.status).toBe(200);
  const { user } = await response.json();
  expect(user).toMatchObject({ disabledAt: expect.any(Number), disabledReason: suspend.reason });
  expect(user).not.toHaveProperty("providerSubject");
  for (const auth of credentials) expect(await resolveSession(request("/", auth))).toBeNull();
  expect((await change(id, desk.headers, { disabled: true, reason: "again" })).status).toBe(400);
  expect(await records(id)).toMatchObject([{ actorUserId: desk.id, action: "user.disable", reason: suspend.reason }]);
  expect((await change(id, desk.headers, { disabled: false })).status).toBe(200);
  expect((await records(id)).map(row => row.action)).toEqual(["user.enable", "user.disable"]);
});

it.skipIf(process.env.RESLOPE_DB_DRIVER === "postgres")("leaves the account active when its credentials cannot be ended", async () => {
  const desk = await signIn("desk"), { id } = await signIn(), key = await personalToken(id);
  await rbacQuery("CREATE TRIGGER stuck BEFORE UPDATE ON publish_tokens WHEN NEW.revoked_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'stuck'); END");
  const report = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    expect((await change(id, desk.headers, suspend)).status).toBe(500);
    expect((await getUser(id))?.disabledAt).toBeNull();
    expect(await resolveSession(request("/", key))).not.toBeNull();
  } finally { report.mockRestore(); }
  await rbacQuery("DROP TRIGGER stuck");
  expect((await change(id, desk.headers, suspend)).status).toBe(200);
  expect(await resolveSession(request("/", key))).toBeNull();
});

function publish(title: string, ownerId?: string, anonOwnerId?: string, text = "Journal") {
  return createSite({ mode: "paste", html: "<title>" + title + "</title><body>" + text + "</body>" }, { ownerId, anonOwnerId });
}

function endpoints(slug: string) {
  const ctx = route({ slug });
  const read = (path: string, who: Credentials) =>
    request(path, who.cookie ? { cookie: who.cookie } : who);
  const site = "/api/v1/artifacts/" + slug;
  const admin = "/api/v1/admin/artifacts/" + slug;
  return {
    page: (who: Credentials = {}) => item.GET(read(site, who), ctx),
    preview: (who: Credentials = {}) => preview(read("/api/preview/" + slug, who), ctx),
    versions: (who: Credentials) => versions(read(site + "/versions", who), ctx),
    activity: (who: Credentials) => activity(read(site + "/admin-activity", who), ctx),
    rename: (who: Credentials) => item.PATCH(request(site, who, "PATCH", { title: "Revision" }), ctx),
    update: (data: object, who: Credentials = operator) => moderation.PATCH(request(admin, who, "PATCH", data), ctx),
    remove: (data: object, who: Credentials = operator) => moderation.DELETE(request(admin, who, "DELETE", data), ctx),
    assign: (email: string, who: Credentials, userId?: unknown) => assign(request(admin + "/owner", who, "POST", { email, userId }), ctx),
  };
}

const takenDown = { takenDown: true, reason: "Under review" };
async function journal(state: "public" | "private" | "removed" = "public") {
  const owner = await signIn();
  const { site, version } = await publish("Survey", owner.id);
  const api = endpoints(site.slug);
  if (state === "private") await updateSiteVisibility(site.id, "private");
  if (state === "removed") expect((await api.update(takenDown)).status).toBe(200);
  return { owner, site, version, api };
}

it.each(["page", "preview"] as const)("a takedown returns Gone on the public %s", async target => {
  expect((await (await journal("removed")).api[target]()).status).toBe(410);
});

it("signing in as another reader still returns Gone", async () => {
  const { api } = await journal("removed");
  expect((await api.page((await signIn()).headers)).status).toBe(410);
});

it("the owner cannot rename a taken-down site", async () => {
  const { api, owner } = await journal("removed");
  expect((await api.rename(owner.headers)).status).toBe(403);
});

it("a takedown hides the listing but retains the owner view and both privileged previews", async () => {
  const { owner, site, api } = await journal();
  const stranger = await signIn();
  const moderationResult = await api.update(takenDown);
  expect(moderationResult.status).toBe(200);
  const { site: summary } = await moderationResult.json();
  expect(summary.takenDownAt).toBeGreaterThan(0);
  for (const field of ["claimToken", "editToken", "anonOwnerId"]) expect(summary).not.toHaveProperty(field);
  expect((await api.page()).status).toBe(410);
  expect((await api.page(stranger.headers)).status).toBe(410);
  expect((await api.preview()).status).toBe(410);
  const opened = await api.page(owner.headers);
  expect(opened.status).toBe(200);
  expect((await opened.json()).site).not.toHaveProperty("takenDownReason");
  for (const who of [owner.headers, operator]) expect((await api.preview(who)).status).toBe(200);
  expect((await api.rename(owner.headers)).status).toBe(403);
  const visible = async () => (await listSites()).some(card => card.slug === site.slug);
  expect(await visible()).toBe(false);
  expect((await listSitesByOwner(owner.id)).find(card => card.slug === site.slug)?.takenDownAt).toBeGreaterThan(0);
  expect((await api.update({ takenDown: false })).status).toBe(200);
  const restored = await api.page();
  expect(restored.status).toBe(200);
  expect(await restored.json()).toMatchObject({ sourceAccess: false });
  expect(await visible()).toBe(true);
  expect((await records(site.id)).map(row => row.action)).toEqual(["site.restore", "site.take_down"]);
});

it("a takedown needs an explanation", async () => {
  const { site, api } = await journal();
  expect((await api.update({ takenDown: true })).status).toBe(400);
  expect(await getSiteBySlug(site.slug)).toMatchObject({ takenDownAt: null, takenDownReason: null });
  expect(await records(site.id)).toEqual([]);
  const explained = { takenDown: true, reason: "x" };
  expect((await api.update(explained)).status).toBe(200);
  expect((await api.update(explained)).status).toBe(400);
  expect(await records(site.id)).toMatchObject([{ action: "site.take_down", reason: "x" }]);
});

it("a second takedown cannot replace the first", async () => {
  expect((await (await journal("removed")).api.update(takenDown)).status).toBe(400);
});

it("an ordinary member cannot find a private site", async () => {
  const { api } = await journal("private");
  expect((await api.page((await signIn()).headers)).status).toBe(404);
});

it("administrative read access gives no rename permission", async () => {
  const { api } = await journal("private");
  expect((await api.rename((await signIn("desk")).headers)).status).toBe(403);
});

it("the read decision distinguishes private owner access from administrator access", async () => {
  const { site, owner, api } = await journal("private");
  const desk = await signIn("desk");
  expect((await api.page((await signIn()).headers)).status).toBe(404);
  expect(await (await api.page(desk.headers)).json()).toMatchObject({ sourceAccess: false });
  expect((await api.preview(desk.headers)).status).toBe(200);
  const access = async ({ cookie }: Credentials) =>
    readAccess(request("/s/" + site.slug, { cookie }), (await getSiteBySlug(site.slug))!);
  expect(await access(desk.headers)).toBe("admin");
  expect(await access(owner.headers)).toBe("capability");
  const loaded = (await getSiteBySlug(site.slug))!;
  for (const [{ cookie }, level] of [[owner.headers, "capability"], [desk.headers, "admin"], [owner.headers, "capability"]] as const) {
    expect(await readAccess(request("/s/" + site.slug, { cookie }), loaded)).toBe(level);
  }
  expect((await api.rename(desk.headers)).status).toBe(403);
});

it.each(["page", "preview", "versions"] as const)("reading only the private %s records administrator access", async key => {
  const { api, site } = await journal("private");
  const desk = await signIn("desk");
  expect((await api[key](desk.headers)).status).toBe(200);
  await flushAfterResponseForTests();
  expect(await records(site.id)).toMatchObject([{ action: "site.view", reason: "private", actorUserId: desk.id }]);
});

it("the hourly read log excludes owners and operators and groups reads across endpoints", async () => {
  const { site, api, owner } = await journal("private");
  const desk = await signIn("desk");
  for (const who of [owner.headers, operator]) {
    await api.page(who);
    await flushAfterResponseForTests();
    expect(await records(site.id)).toEqual([]);
  }
  await api.page(desk.headers);
  await flushAfterResponseForTests();
  expect(await (await api.page(desk.headers)).json()).toMatchObject({ sourceAccess: false });
  expect((await api.preview(desk.headers)).status).toBe(200);
  expect((await api.versions(desk.headers)).status).toBe(200);
  await flushAfterResponseForTests();
  expect(await records(site.id)).toMatchObject([{ actorUserId: desk.id, reason: "private", action: "site.view" }]);
});

async function moderated() {
  const { owner, site, api } = await journal("private");
  const { headers } = await signIn("desk");
  const initial = await api.activity(owner.headers);
  expect(initial.status).toBe(200);
  expect((await initial.json()).entries).toEqual([]);
  const sameOrigin = request("/api/v1/artifacts/" + site.slug + "/admin-activity", owner.headers);
  expect((await activity(sameOrigin, route({ slug: site.slug }))).status).toBe(200);
  await api.preview(headers);
  await api.update(takenDown, headers);
  await api.update({ takenDown: false }, headers);
  return { owner, site, api, headers };
}

it.each(["a guest", "an unrelated member"])("the owner's activity log refuses requests from %s", async actor => {
  const { api } = await moderated();
  expect((await api.activity(actor === "a guest" ? {} : (await signIn()).headers)).status).toBe(404);
});

it("owners see dated reasons without staff identities, including after deletion", async () => {
  const { owner, site, api, headers } = await moderated();
  const response = await api.activity(owner.headers);
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).toMatchObject({ truncated: false, limit: 200 });
  expect(body.entries.map((entry: { action: string }) => entry.action).sort()).toEqual(["site.restore", "site.take_down", "site.view"]);
  for (const event of body.entries) {
    expect(event.at).toBeGreaterThan(0);
    expect(event).not.toHaveProperty("actorKind");
    expect(event).not.toHaveProperty("actorUserId");
    if (event.action === "site.take_down") expect(event.reason).toBe(takenDown.reason);
  }
  expect((await api.activity((await signIn()).headers)).status).toBe(404);
  expect((await api.activity({})).status).toBe(404);
  expect(await (await api.activity(owner.headers)).json()).toMatchObject({ truncated: false, limit: 200 });
  expect((await api.remove({ reason: "Duplicate" }, headers)).status).toBe(200);
  const archived = await api.activity(owner.headers);
  expect(archived.status).toBe(200);
  expect((await archived.json()).entries[0]).toMatchObject({ action: "site.delete", reason: "Duplicate" });
  expect(await records(site.id)).toHaveLength(4);
});

async function catalog(filters = "") {
  return (await inventory(request("/api/v1/admin/artifacts" + filters, operator))).json();
}

const purge = () => purgeDeletedSites({ retentionMs: 0 });
const nothing = { purged: 0, errors: 0 };

it("purge after a second deletion removes the files and index and makes restore impossible", async () => {
  const { site, version, api } = await journal();
  const index = (table: string) => rbacQuery("SELECT site_id FROM " + table + " WHERE site_id=$1", [site.id]);
  await flushAfterResponseForTests();
  expect(await index("site_index")).toHaveLength(1);
  expect(await deleteSite(site.slug)).toBe(true);
  expect(await getSiteView(site.slug)).toBeNull();
  expect(await getStorage().stat(site.id, version.id, version.entry)).toBe("file");
  const match = expect.objectContaining({ slug: site.slug });
  expect((await catalog("?state=deleted")).sites).toContainEqual(match);
  expect((await catalog()).sites).not.toContainEqual(match);
  expect((await api.update({ deleted: false })).status).toBe(200);
  expect(await getSiteView(site.slug)).not.toBeNull();
  expect((await api.preview()).status).toBe(200);
  expect(await deleteSite(site.slug)).toBe(true);
  expect(await purge()).toEqual({ purged: 1, errors: 0 });
  expect(await getStorage().stat(site.id, version.id, version.entry)).toBe("missing");
  expect((await getSiteBySlug(site.slug))?.purgedAt).toBeGreaterThan(0);
  const tables = ["site_index", "site_files", "site_texts"];
  if (config.dbDriver === "sqlite") tables.push("site_texts_fts");
  for (const table of tables) expect(await index(table), table).toEqual([]);
  expect((await api.update({ deleted: false })).status).toBe(400);
  expect(await purge()).toEqual(nothing);
});

it("a minute of retention protects a recently deleted file", async () => {
  const { site, version } = await publish("Schedule");
  await deleteSite(site.slug);
  expect(await purgeDeletedSites({ retentionMs: 60_000 })).toEqual(nothing);
  expect(await getStorage().stat(site.id, version.id, version.entry)).toBe("file");
});

it("an operator cannot delete without a reason", async () => {
  expect((await (await journal()).api.remove({})).status).toBe(400);
});

it("deleting on behalf of an owner records the operator and reason", async () => {
  const { site, api } = await journal();
  expect((await api.remove({})).status).toBe(400);
  expect((await api.remove({ reason: "Removed by request" })).status).toBe(200);
  expect(await getSiteView(site.slug)).toBeNull();
  expect(await records(site.id)).toMatchObject([{ actorKind: "token", reason: "Removed by request", action: "site.delete" }]);
});

it.each(["RESLOPE_S3_REGION", "RESLOPE_OAUTH_CLIENT_HOSTS"])("runtime diagnostics name %s without revealing its value", async key => {
  vi.stubEnv("RESLOPE_STORAGE_DRIVER", "s3");
  for (const part of ["BUCKET", "ENDPOINT", "ACCESS_KEY_ID", "SECRET_ACCESS_KEY"]) vi.stubEnv("RESLOPE_S3_" + part, "sample");
  vi.stubEnv(key, "https://reader:sample-password@files.example");
  const response = await dashboard(operator);
  expect(response.status).toBe(200);
  const { runtime } = await response.json();
  expect(runtime.errors.join(" ")).toContain(key);
  expect(JSON.stringify(runtime)).not.toContain("sample-password");
});

it("storage order includes recoverable bytes while the publication count excludes deleted items", async () => {
  const desk = await signIn("desk");
  const author = await signIn("botany"), reviewer = await signIn("cartography");
  await publish("Notes", author.id, undefined, "a".repeat(5000));
  const draft = await publish("Earlier notes", author.id);
  await publish("Index", reviewer.id);
  await deleteSite(draft.site.slug);
  const list = await (await users(request("/api/v1/admin/users?sort=storage", desk.headers))).json();
  expect(list).toMatchObject({ total: 3, offset: 0, limit: 50, quota: { sites: expect.any(Number), bytes: expect.any(Number) } });
  const [first] = list.users;
  expect(first).toMatchObject({
    email: author.email, isAdmin: false, siteCount: 1, memberships: expect.arrayContaining([expect.objectContaining({ id: "init" })]),
  });
  expect(first.byteTotal).toBeGreaterThan(5000);
  expect(first).not.toHaveProperty("providerSubject");

  const filterUsers = async (filter: string) => (await users(request("/api/v1/admin/users?" + filter, operator))).json();
  expect(await filterUsers("q=CARTOGRAPHY")).toMatchObject({ total: 1, users: [{ email: reviewer.email }] });
  const { user } = await (await change(reviewer.id, operator, suspend)).json();
  expect(user).toMatchObject({ id: reviewer.id, disabledReason: suspend.reason, disabledAt: expect.any(Number) });
  for (const key of ["providerSubject", "isAdmin", "memberships", "byteTotal", "siteCount"]) expect(user).not.toHaveProperty(key);
  expect((await filterUsers("disabled=1")).users).toMatchObject([{ email: reviewer.email }]);
});

it("case-insensitive and disabled filters include accounts without sites", async () => {
  const subject = await signIn("cartography");
  await signIn("botany");
  const list = async (filter: string) => (await users(request("/api/v1/admin/users?" + filter, operator))).json();
  expect(await list("q=CARTOGRAPHY")).toMatchObject({ total: 1, users: [{ email: subject.email }] });
  expect((await change(subject.id, operator, suspend)).status).toBe(200);
  expect((await list("disabled=1")).users).toMatchObject([{ email: subject.email }]);
});

async function twoSites() {
  const writer = await signIn("botany");
  const { site } = await publish("Wetland atlas", writer.id);
  const other = await publish("Field list", undefined, "anon_map");
  return { site, writer, anonymous: other.site };
}

it("the site list reports account ownership and size while keeping the browser identifier private", async () => {
  const { site, writer, anonymous } = await twoSites();
  const list = await catalog();
  expect(list.total).toBe(2);
  const owned = list.sites.find((entry: { slug: string }) => entry.slug === site.slug);
  expect(owned).toMatchObject({ ownerEmail: writer.email, anonymous: false, versionCount: 1 });
  expect(owned.byteTotal).toBeGreaterThan(0);
  expect(list.sites.find((entry: { slug: string }) => entry.slug === anonymous.slug)).not.toHaveProperty("anonOwnerId");
  for (const [filter, match] of [
    ["?anonymous=1", anonymous], ["?q=botany@", site], ["?q=wetland", site], ["?q=" + site.slug, site],
  ] as const) expect((await catalog(filter)).sites, filter).toMatchObject([{ slug: match.slug }]);
});

it("the dashboard reflects moderation and the history records even an empty purge", async () => {
  const { site } = await twoSites();
  await endpoints(site.slug).update(takenDown);
  const result = await (await dashboard(operator)).json();
  expect(result.overview).toMatchObject({ users: 1, disabledUsers: 0, sites: 2, anonymousSites: 1, deletedSites: 0, takenDownSites: 1 });
  expect(result.overview.byteTotal).toBeGreaterThan(0);
  expect(result.runtime.lines).toContainEqual(expect.stringMatching(/^administrators:/));
  expect(result.recent[0].action).toBe("site.take_down");
  const task = "purge-deleted";
  const job = await maintenance(request("/api/v1/admin/maintenance", operator, "POST", { task }));
  expect(job.status).toBe(200);
  expect(await job.json()).toEqual({ task, result: nothing });
  const response = await log(request("/api/v1/admin/log", operator));
  expect((await response.json()).entries).toContainEqual(expect.objectContaining({ action: "maintenance.purge_deleted" }));
});

async function recovery(privateSite = true) {
  if (privateSite) vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", undefined);
  const admin = await signIn("desk"), recipient = await signIn("author");
  const { site } = await publish("Lost field notes");
  if (privateSite) await updateSiteVisibility(site.id, "private");
  const claim = (headers: Credentials, email = recipient.email) => endpoints(site.slug).assign(email, headers);
  const owner = async () => (await getSiteBySlug(site.slug))?.ownerId;
  return { admin, recipient, claim, site, owner };
}

it.each(["recipient", "absent origin", "foreign origin", "unknown account"] as const)("private recovery refuses %s", async scenario => {
  const { claim, recipient, admin, owner } = await recovery();
  const { cookie } = admin.headers;
  const attempts = {
    recipient: () => claim(recipient.headers),
    "absent origin": () => claim({ cookie }),
    "foreign origin": () => claim({ cookie, origin: "https://unrelated.example" }),
    "unknown account": () => claim(admin.headers, "absent@example.org"),
  };
  const response = await attempts[scenario]();
  expect(response.status).toBe(scenario === "unknown account" ? 404 : 401);
  expect(await owner()).toBeNull();
});

it("two simultaneous recovery requests without an operator credential make one assignment", async () => {
  const { claim, admin, recipient, owner, site } = await recovery();
  expect((await claim(recipient.headers)).status).toBe(401);
  expect((await claim({ cookie: admin.headers.cookie })).status).toBe(401);
  expect((await claim({ ...admin.headers, origin: "https://unrelated.example" })).status).toBe(401);
  expect((await claim(admin.headers, "absent@example.org")).status).toBe(404);
  const results = await Promise.all([claim(admin.headers), claim(admin.headers)]);
  expect(results.map(row => row.status).sort()).toEqual([200, 409]);
  expect(await owner()).toBe(recipient.id);
  const entries = await listAdminLog({ targetId: site.id, limit: 10 });
  expect(entries).toMatchObject([{ action: "site.assign_owner", actorUserId: admin.id }]);
});

it("gives an artifact only to the named account when several have verified the address", async () => {
  const { admin, recipient, site, owner } = await recovery();
  const twin = await upsertUser({ authProvider: "test", providerSubject: createId("sub"), email: recipient.email, emailVerified: true });
  const give = (userId: unknown) => endpoints(site.slug).assign(recipient.email, admin.headers, userId);
  for (const [id, status] of [[admin.id, 404], ["usr_unknown", 404], [7, 400], [null, 400]] as const) expect((await give(id)).status).toBe(status);
  expect(await owner()).toBeNull();
  const given = await give(twin.id);
  expect(given.status).toBe(200);
  expect(await given.json()).toEqual({ ok: true, ownerId: twin.id });
  expect(await owner()).toBe(twin.id);
});

it("gives no artifact to an account that loses the address just before", async () => {
  const { admin, recipient, claim, owner } = await recovery(), run = db.rbacTransaction;
  const moved = vi.spyOn(db, "rbacTransaction").mockImplementationOnce(async work => {
    await rbacQuery("UPDATE users SET email=NULL WHERE id=$1", [recipient.id]);
    return run(work);
  });
  const refused = await claim(admin.headers);
  expect(moved).toHaveBeenCalledOnce();
  expect([refused.status, await refused.json()]).toMatchObject([404, { code: "user_not_found" }]);
  expect(await owner()).toBeNull();
});

it("does not give an artifact to a guest", async () => {
  const { admin, recipient, claim, owner } = await recovery(), [, domain] = admin.email.split("@");
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", domain);
  vi.stubEnv("RESLOPE_GUEST_SIGN_IN", "1");
  await rbacQuery("UPDATE users SET guest_since=1 WHERE id=$1", [recipient.id]);
  const refused = await claim(admin.headers);
  expect([refused.status, await refused.json()]).toMatchObject([403, { error: "Artifacts cannot be transferred to a guest account" }]);
  expect(await owner()).toBeNull();
  await rbacQuery("UPDATE users SET guest_since=NULL WHERE id=$1", [recipient.id]);
  expect((await claim(admin.headers)).status).toBe(200);
});

it("a listed administrator cannot assign a site through an ordinary personal token", async () => {
  const { admin, claim } = await recovery(false);
  expect((await claim(await personalToken(admin.id))).status).toBe(403);
});

it("an operator can assign without Origin only once", async () => {
  const { owner, recipient, admin, claim } = await recovery(false);
  expect((await claim(await personalToken(admin.id))).status).toBe(403);
  expect((await claim(operator)).status).toBe(200);
  expect((await claim(operator)).status).toBe(409);
  expect(await owner()).toBe(recipient.id);
});

it("an administrator cannot transfer ownership if the log insert fails", async () => {
  const { site, admin, recipient, owner } = await recovery(false);
  const event = {
    id: createId("entry"), actorKind: "user" as const, actorUserId: admin.id,
    action: "site.assign_owner" as const, targetKind: "site" as const, targetId: site.id,
    reason: "Recovered", ip: null, createdAt: Date.now(),
  };
  const audit = auditRow(testAudit({ actor: { userId: admin.id, kind: "admin", anonId: null } }), site.id, null, "claim");
  await insertAdminLog(event);
  await expect(claimSiteAudited(site.id, recipient.id, audit, event)).rejects.toThrow();
  expect(await owner()).toBeNull();
});
