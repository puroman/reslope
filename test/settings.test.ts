import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, PUT } from "@/lib/application/account/admin-settings";
import { maintenance } from "@/lib/application/account/administration";
import { POST as edit } from "@/lib/application/edit";
import { GET as preview } from "@/lib/application/preview-file";
import { POST as share } from "@/lib/application/shares";
import * as sites from "@/lib/application/site";
import { POST as publish } from "@/lib/application/site-collection";
import { pruneAuditLogs, pruneAuditLogsJob } from "@/lib/audit-retention";
import { describePermissions } from "@/lib/authz";
import * as database from "@/lib/db";
import { rbacQuery } from "@/lib/db";
import { listAdminLog, listSettings } from "@/lib/db-admin";
import { getSite, getSiteBySlug } from "@/lib/db-sites";
import * as model from "@/lib/metadata-model";
import { putTenantAdmin } from "@/lib/role-bindings";
import { describeRuntime } from "@/lib/runtime";
import { describeSettings, policy, refreshSettings, updateSettings } from "@/lib/settings";
import { createSite } from "@/lib/sites";
import { configureLogin, operator, origin, request, route, signIn, workspace, type Credentials } from "./fixtures/administration";
import { setSiteOwnerIfUnowned } from "./fixtures/legacy-identity";
import { saveSetting } from "./fixtures/stored";

workspace("console");

const endpoint = "/api/v1/admin/settings";
const save = (values: object, credentials: Credentials = operator) => PUT(request(endpoint, credentials, "PUT", { values }));
const run = (task: string, credentials: Credentials = operator, dryRun?: boolean) =>
  maintenance(request("/api/v1/admin/maintenance", credentials, "POST", { task, dryRun }));
const history = () => listAdminLog({ targetId: "settings" });
const days = (auditRetentionDays: number | null) => updateSettings({ auditRetentionDays }, null);
const day = 86_400_000;
const retention = "RESLOPE_AUDIT_RETENTION_DAYS";

beforeEach(() => {
  for (const key of [retention, "RESLOPE_QUOTA_SITES_PER_USER", "RESLOPE_ANONYMOUS_SITES", "RESLOPE_ADMIN_EMAILS"]) {
    vi.stubEnv(key, undefined);
  }
});

async function checkInventory() {
  const response = await GET(request(endpoint, operator));
  expect(response.status).toBe(200);
  const { settings } = await response.json();
  expect(settings.map(({ key }: { key: string }) => key)).toEqual([
    "createPolicy", "anonymousSites", "defaultVisibility", "defaultViewerAccess", "defaultComments", "illustratedCovers", "anonSiteTtlDays",
    "notificationRetentionDays", "auditRetentionDays", "quotaSitesPerUser", "quotaBytesPerUser",
    "quotaSitesPerAnon", "quotaBytesPerAnon", "oauthClientHosts", "oauthDcr", "oauthAppSchemes",
    "signInPolicy", "signInDomains", "signInEmails",
  ]);
}

it("the settings inventory requires a login", async () => {
  expect((await GET(request(endpoint))).status).toBe(401);
});

it("a signed-out caller cannot set the audit lifetime", async () => {
  expect((await save({ auditRetentionDays: 1 }, {})).status).toBe(401);
});

it("the console rejects a hidden default visibility", async () => {
  expect((await save({ defaultVisibility: "hidden" })).status).toBe(400);
});

it("an operator changes the next publication and equivalent inputs leave a single audit record", async () => {
  expect((await GET(request(endpoint))).status).toBe(401);
  await checkInventory();
  expect((await save({ defaultVisibility: "hidden" })).status).toBe(400);
  const response = await save({ quotaSitesPerAnon: "5", defaultVisibility: "unlisted" });
  expect(response.status).toBe(200);
  const { changed, settings } = await response.json();
  expect(changed.sort()).toEqual(["defaultVisibility", "quotaSitesPerAnon"]);
  expect(settings).toContainEqual(expect.objectContaining({ key: "defaultVisibility", source: "console", value: "unlisted" }));
  expect(policy.defaultVisibility).toBe("unlisted");
  const initial = await history();
  expect(initial[0].reason).toContain("quotaSitesPerAnon=5");
  expect(initial).toMatchObject([{
    action: "settings.update", actorKind: "token", reason: expect.stringContaining("defaultVisibility=unlisted"),
  }]);
  const again = await save({ defaultVisibility: "unlisted", quotaSitesPerAnon: 5, createPolicy: null });
  expect(await again.json()).toMatchObject({ changed: [] });
  expect(await history()).toEqual(initial);
  const { site } = await createSite({ mode: "paste", html: "<title>Library</title>" }, { anonOwnerId: "anon_new" });
  expect(site.visibility).toBe("unlisted");
});

it("resetting a quota reveals the latest environment value", async () => {
  const env = "RESLOPE_QUOTA_SITES_PER_USER";
  const quota = () => policy.quota.sitesPerUser;
  expect(quota()).toBe(0);
  vi.stubEnv(env, "7");
  expect(quota()).toBe(7);
  await updateSettings({ quotaSitesPerUser: 3 }, "usr_operator");
  expect(quota()).toBe(3);
  vi.stubEnv(env, "9");
  expect(quota()).toBe(3);
  await updateSettings({ quotaSitesPerUser: null }, "usr_operator");
  expect(quota()).toBe(9);
  expect(await describeSettings()).toContainEqual(expect.objectContaining({
    key: "quotaSitesPerUser", env, envValue: 9, source: "environment", value: 9,
  }));
});

const invalidChanges = [
  ["unsupported publishing policy", { createPolicy: "everyone" }, /expected one of/],
  ["negative lifetime", { anonSiteTtlDays: -1 }, /whole number/],
  ["mixed valid and invalid values", { anonSiteTtlDays: 30, createPolicy: "bogus" }, /expected one of/],
] as const;

it.each([...invalidChanges, ["unknown key", { nope: 1 }, /Unknown setting/] as const])("rejects the entire update for %s", async (_, changes, message) => {
  await expect(updateSettings(changes as Parameters<typeof updateSettings>[0], null)).rejects.toThrow(message);
  expect((await describeSettings()).every(entry => entry.source === "environment")).toBe(true);
});

it("a valid lifetime still applies after rejected updates and survives an unknown key", async () => {
  for (const [label, values, error] of invalidChanges) {
    await expect(updateSettings(values, null), label).rejects.toThrow(error);
  }
  expect((await describeSettings()).every(entry => entry.source === "environment")).toBe(true);
  await updateSettings({ anonSiteTtlDays: "30" }, null);
  expect(policy.anonSiteTtlMs).toBe(30 * day);
  await expect(updateSettings({ nope: 1 } as never, null)).rejects.toThrow(/Unknown setting/);
  expect(policy.anonSiteTtlMs).toBe(30 * day);
});

it("a refresh keeps the console's full access override", async () => {
  vi.stubEnv("RESLOPE_ANONYMOUS_SITES", "read-only");
  expect(policy.anonymousSites).toBe("read-only");
  await updateSettings({ anonymousSites: "full" }, null);
  await refreshSettings();
  expect(policy.anonymousSites).toBe("full");
});

it("the runtime describes read-only creators as a supported open policy", async () => {
  await updateSettings({ createPolicy: "open", anonymousSites: "read-only" }, null);
  const { warnings, lines } = describeRuntime();
  expect(lines).toContainEqual(expect.stringMatching(/^create policy:.*anonymous creators: read-only/));
  expect(warnings.join(" ")).not.toContain("read-only");
});

async function privateUpload() {
  configureLogin();
  vi.stubEnv("RESLOPE_CREATE_POLICY", "open");
  vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", "private");
  await updateSettings({ anonymousSites: "read-only" }, null);
  const browser = { cookie: "__Host-reslope_anon=anon_guide", origin };
  const response = await publish(request("/api/v1/artifacts", browser, "POST", { mode: "paste", html: "<h1>Route</h1>" }));
  expect(response.status).toBe(200);
  const { slug } = await response.json() as { slug: string };
  const path = "/api/v1/artifacts/" + slug;
  const ctx = route({ slug });
  return {
    slug, browser, path, ctx,
    rename: () => sites.PATCH(request(path, browser, "PATCH", { title: "New route" }), ctx),
    edit: (headers = browser) => edit(request(path + "/edit", headers, "POST", { content: "<title>Map</title>" }), ctx),
    share: (headers = browser) => share(request(path + "/shares", headers, "POST", { policy: "public" }), ctx),
    delete: () => sites.DELETE(request(path, browser, "DELETE"), ctx),
  };
}

async function checkReadOnlyAccess({ path, slug, browser, ctx }: Awaited<ReturnType<typeof privateUpload>>) {
  const response = await sites.GET(request(path, browser), ctx);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ sourceAccess: false });
  expect((await preview(request("/api/preview/" + slug, browser), ctx)).status).toBe(200);
  expect((await sites.GET(request(path), ctx)).status).toBe(404);
  const row = (await getSiteBySlug(slug))!;
  expect(await describePermissions(request("/s/" + slug, browser), (await getSite(row.id))!)).toMatchObject({
    needsLogin: true, canManageSharing: false, canEditContent: false, canDelete: false,
    reason: "Sign in and add this site to your account in Settings",
  });
}

it("another browser cannot open the private upload", async () => {
  const { path, ctx } = await privateUpload();
  expect((await sites.GET(request(path), ctx)).status).toBe(404);
});

it.each(["edit", "share", "rename", "delete"] as const)("a read-only creator cannot %s", async action => {
  const item = await privateUpload();
  expect((await item[action]()).status).toBe(403);
});

it("full access allows a rename and a subsequent claim allows the account to edit and share", async () => {
  const item = await privateUpload();
  await checkReadOnlyAccess(item);
  for (const operation of [item.edit, item.share, item.rename, item.delete]) {
    expect((await operation()).status).toBe(403);
  }
  await updateSettings({ anonymousSites: "full" }, null);
  expect((await item.rename()).status).toBe(200);
  await updateSettings({ anonymousSites: "read-only" }, null);
  const author = await signIn();
  expect(await setSiteOwnerIfUnowned((await getSiteBySlug(item.slug))!.id, author.id)).toBe(true);
  expect((await item.edit(author.headers)).status).toBe(200);
  expect((await item.share(author.headers)).status).toBe(201);
});

const now = 1_900_000_000_000;
const batch = { limit: 1, now };
const counts = (n: number) => ({ admin_log: n, audit_log: n, rbac_audit: n });
const override = (text: string) => saveSetting("global", "auditRetentionDays", text);
const log = (id: string, at: number) => rbacQuery(
  "INSERT INTO admin_log(id,actor_kind,action,target_kind,target_id,created_at) VALUES($1,'token','site.view','site','guide',$2)",
  [id, at]);

describe("expiry across all three histories", () => {
  beforeEach(async () => {
    for (const [key, age] of [["past", 31], ["edge", 30], ["today", 0]] as const) {
      const time = now - age * day;
      await log(key, time);
      await rbacQuery("INSERT INTO audit_log(id,site_id,action,editor_kind,created_at) VALUES($1,'guide','edit','user',$2)", [key, time]);
      await rbacQuery("INSERT INTO rbac_audit(id,tenant_id,action,target_id,reason,created_at) VALUES($1,'init','member.set','guide','fixture',$2)", [key, time]);
    }
  });

  it("keeps everything until a lifetime applies and preserves the exact cutoff", async () => {
    expect((await pruneAuditLogs({ now })).deleted).toEqual(counts(0));
    vi.stubEnv(retention, "30");
    await days(0);
    expect(await pruneAuditLogs({ now })).toMatchObject({ retentionDays: 0, deleted: counts(0) });
    await days(null);
    expect((await pruneAuditLogs({ now })).deleted).toEqual(counts(1));
    for (const table of Object.keys(counts(0))) {
      expect(await rbacQuery("SELECT id FROM " + table + " ORDER BY id")).toEqual([{ id: "edge" }, { id: "today" }]);
    }
  });

  it("a single batch reads stored changes immediately and limits each table independently", async () => {
    await days(1);
    await override("0");
    expect((await pruneAuditLogs(batch)).retentionDays).toBe(0);
    await override("1");
    for (let pass = 0; pass < 2; pass++) expect((await pruneAuditLogs(batch)).deleted).toEqual(counts(1));
    expect((await pruneAuditLogs({ now })).deleted).toEqual(counts(0));
  });

  it("the job finishes two full batches with an empty third transaction", async () => {
    await days(1);
    expect(await pruneAuditLogsJob(batch)).toMatchObject({ deleted: counts(2), batches: 3, budgetExhausted: false });
  });

  it("a reset committed between two transactions stops further deletion", async () => {
    await days(1);
    const transaction = database.rbacTransaction;
    vi.spyOn(database, "rbacTransaction").mockImplementationOnce(async work => {
      const result = await transaction(work);
      await override("0");
      return result;
    });
    expect(await pruneAuditLogsJob(batch)).toMatchObject({
      retentionDays: 0, batches: 2, budgetExhausted: false, deleted: counts(1),
    });
  });

  it("a 50 ms budget stops after the first batch and the next job resumes", async () => {
    await days(1);
    const clock = vi.spyOn(performance, "now").mockReturnValueOnce(0).mockReturnValue(100);
    const partial = await pruneAuditLogsJob({ ...batch, budgetMs: 50 });
    clock.mockRestore();
    expect(partial).toMatchObject({ budgetExhausted: true, batches: 1, deleted: counts(1) });
    expect((await pruneAuditLogsJob(batch)).deleted).toEqual(counts(1));
  });
});

const invalidDays = [-1, 1.5, 3651];
const malformedEnv = ["-1", "1.5", "3651", "30days"];
const malformedRows = ["invalid-json", '"30"', "-1", "null", "3651"];

it.each(invalidDays)("the console refuses %s retention days", async value => {
  await expect(days(value)).rejects.toThrow(/whole number/);
});

it.each(malformedEnv)("environment value %s leaves retention off", async value => {
  vi.stubEnv(retention, value);
  expect((await pruneAuditLogs()).retentionDays).toBe(0);
});

it.each(malformedRows)("stored %s blocks deletion despite the environment", async value => {
  vi.stubEnv(retention, "30");
  await override(value);
  expect((await pruneAuditLogs()).retentionDays).toBe(0);
});

it("successive malformed policies keep pruning off and the batch limit in force", async () => {
  await expect(pruneAuditLogs({ limit: 1001 })).rejects.toThrow(/Invalid/);
  for (const value of malformedEnv) {
    vi.stubEnv(retention, value);
    expect((await pruneAuditLogs()).retentionDays, value).toBe(0);
  }
  vi.stubEnv(retention, "30");
  for (const row of malformedRows) {
    await override(row);
    expect((await pruneAuditLogs()).retentionDays, row).toBe(0);
  }
  await expect(pruneAuditLogs({ limit: 1001 })).rejects.toThrow(/Invalid/);
});

it("a 90-day operator override appears in the audit history", async () => {
  for (const value of invalidDays) await expect(days(value)).rejects.toThrow(/whole number/);
  expect((await save({ auditRetentionDays: 90 })).status).toBe(200);
  expect((await history())[0].reason).toContain("auditRetentionDays=90");
  expect((await save({ auditRetentionDays: 1 }, {})).status).toBe(401);
});

async function manager() {
  const user = await signIn();
  await putTenantAdmin(rbacQuery, "init", user.id, true, null);
  return user;
}

const retentionActions = {
  configure: (credentials: Credentials) => save({ auditRetentionDays: 30 }, credentials),
  prune: (credentials: Credentials) => run("prune-audit", credentials),
};

describe.each(["configure", "prune"] as const)("%s audit history", action => {
  it("a tenant administrator lacks platform permission", async () => {
    expect((await retentionActions[action]((await manager()).headers)).status).toBe(401);
  });
  it("a listed administrator cannot submit from a foreign origin", async () => {
    const { headers, email } = await manager();
    vi.stubEnv("RESLOPE_ADMIN_EMAILS", email);
    expect((await retentionActions[action]({ ...headers, origin: "https://another.example" })).status).toBe(401);
  });
});

it("same-origin administration applies the 30-day policy to a recorded prune", async () => {
  const { email, headers } = await manager();
  async function denied(credentials: Credentials) {
    expect((await retentionActions.configure(credentials)).status).toBe(401);
    expect((await retentionActions.prune(credentials)).status).toBe(401);
  }
  await denied(headers);
  vi.stubEnv("RESLOPE_ADMIN_EMAILS", email);
  await denied({ ...headers, origin: "https://another.example" });
  expect((await retentionActions.configure(headers)).status).toBe(200);
  const response = await retentionActions.prune(headers);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ result: { retentionDays: 30 } });
  expect((await listAdminLog({ targetId: "prune-audit" }))[0].action).toBe("maintenance.prune_audit");
});

it.each(["expire-anonymous", "backfill-text", "prune-audit", "sweep-uploads", "purge-deleted"])(
  "%s refuses a dry run without removing or adding log entries", async task => {
    await days(1);
    await log("early", 1);
    expect((await run(task, operator, true)).status).toBe(400);
    expect(await rbacQuery("SELECT id FROM admin_log")).toEqual([{ id: "early" }]);
    expect(await listAdminLog({ targetId: "prune-audit" })).toEqual([]);
  });

it("a conflicting audit key prevents the settings transaction from committing", async () => {
  await log("taken", 1);
  vi.spyOn(model, "createId").mockReturnValue("taken");
  expect((await save({ auditRetentionDays: 1 })).status).toBe(500);
  expect(await listSettings("global")).toEqual([]);
});
