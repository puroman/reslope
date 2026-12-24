import { beforeEach, it, expect, vi } from "vitest";
import { closeDbForTests, rbacQuery as query } from "@/lib/db";
import { upsertUser, insertOauthTokens, insertPublishToken } from "@/lib/db-accounts";
import { getSite } from "@/lib/db-sites";
import { createId } from "@/lib/metadata-model";
import { createSite } from "@/lib/sites";
import { mintSession } from "@/lib/session";
import { POST } from "@/lib/application/account/sharing-batch";
import { POST as independent } from "@/lib/application/shares";
import { siteSharingChange } from "@/lib/application/main-sharing";
import { scopeChange } from "@/lib/application/account/sharing-scopes";
import { putTenantAdmin } from "@/lib/role-bindings";
import { managedMainPasscode } from "@/lib/main-passcode";
import * as links from "@/lib/main-link";
import { hashTokenSecret, OAUTH_ACCESS_TOKEN_PREFIX } from "@/lib/publish-token";
import { SCOPE_READ } from "@/lib/delegation/scopes";
import { resolveShareAccess } from "@/lib/share";
import { putUserSiteRole } from "./site-role";

const origin = "https://batch.test";
const reason = "Apply the owner's requested sharing correction";
const mute = { comments: false }, open = { audience: "anyone" };
const log = () => query("SELECT id FROM rbac_audit WHERE action='sharing.main'");
beforeEach(() => {
  vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", "private");
  return async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await closeDbForTests();
  };
});

function post(cookie: string, body: object, headers = {}, url = origin + "/api/v1/me/sharing/batch") {
  return new Request(url, { method: "POST", body: JSON.stringify(body),
    headers: { cookie, origin, "content-type": "application/json", ...headers } });
}
async function reply(response: Promise<Response>, status = 200) {
  const result = await response;
  expect(result.status).toBe(status);
  return result.json();
}
async function catalog() {
  const { id } = await upsertUser({ authProvider: "batch", providerSubject: createId("user") });
  const { cookie } = await mintSession(new Request(origin), id);
  const request = new Request(origin, { method: "POST", headers: { origin, cookie } });
  const publish = async (n: number) =>
    (await createSite({ mode: "paste", html: "<h1>Batch " + n + "</h1>" }, { ownerId: id })).site;
  const sites = [await publish(0), await publish(1), await publish(2)];
  const select = (n = 2) => sites.slice(0, n).map(site => site.slug);
  const send = (body: object, headers?: Record<string, string>) => POST(post(cookie, body, headers));
  const inspect = (n: number) => links.getSiteSharing(sites[n]);
  const customize = (n: number, audience: "login" | "anyone" | "passcode" | "public", comments = true) =>
    siteSharingChange(request, sites[n].id, { action: "custom", policy: { audience, comments } });
  async function apply(changes: object, slugs = select()) {
    const { snapshot, confirmation } = await reply(send({ changes, slugs }));
    return reply(send({ changes, slugs, confirmation, expectedSnapshot: snapshot }));
  }
  return { id, cookie, request, sites, select, send, inspect, customize, apply };
}

it.each([
  { audience: "public" }, { audience: "passcode" }, { comments: "yes" }, { unknown: true },
  { listInDiscover: true }, { audience: "private", listInDiscover: true },
  { audience: "login", listInDiscover: false }, { ...open, listInDiscover: "yes" },
])("rejects the unsupported change %j", async changes => {
  const { send, select } = await catalog();
  expect((await send({ slugs: select(1), changes })).status).toBe(400);
});
it("rejects a repeated slug", async () => {
  const { select, send } = await catalog();
  expect((await send({ slugs: [...select(1), ...select(1)], changes: {} })).status).toBe(400);
});
it("refuses another origin", async () => {
  const { send, select } = await catalog();
  expect((await send({ slugs: select(1), changes: open }, { origin: "https://evil.test" })).status).toBe(403);
});
it("refuses to preview someone else's site alongside mine", async () => {
  const a = await catalog(), b = await catalog();
  expect([403, 404]).toContain((await a.send({ slugs: [...a.select(1), ...b.select(1)], changes: open })).status);
});
it("requires a live session through confirmation", async () => {
  const { select, send, id } = await catalog(), body = { slugs: select(1), changes: mute };
  const { confirmation } = await reply(send(body));
  await query("UPDATE sessions SET revoked_at=$1 WHERE user_id=$2", [Date.now(), id]);
  expect((await send({ ...body, confirmation })).status).toBe(401);
});
it.each(["revoked", "read-only"])("rejects a %s bearer even with the owner's cookie", async credential => {
  const { select, send, id: userId } = await catalog(), now = Date.now();
  const revoked = credential === "revoked";
  const secret = revoked ? "ahp_batch-revoked" : OAUTH_ACCESS_TOKEN_PREFIX + "batch-read-only";
  const id = hashTokenSecret(secret);
  if (revoked) {
    await insertPublishToken({ id, userId, name: "batch", createdAt: now });
    await query("UPDATE publish_tokens SET revoked_at=$1 WHERE id=$2", [Date.now(), id]);
  } else {
    await insertOauthTokens([{ id, userId, grantId: createId("grant"), kind: "access", scope: SCOPE_READ,
      clientName: "Batch client", clientId: "https://client.test", resource: origin + "/mcp",
      createdAt: now, grantCreatedAt: now, expiresAt: now + 60000, absoluteExpiresAt: now + 60000,
      lastUsedAt: null, revokedAt: null }]);
  }
  const response = await send({ slugs: select(1), changes: {} }, { authorization: "Bearer " + secret });
  expect(response.status).toBe(revoked ? 401 : 403);
});

it.each(["expectedSnapshot", "confirmation"])("detects a concurrent policy edit via %s", async field => {
  const c = await catalog(), body = { slugs: c.select(), changes: open };
  const { snapshot, confirmation } = await reply(c.send(body));
  await c.customize(1, "login", false);
  expect((await c.send({ ...body, [field]: field === "confirmation" ? confirmation : snapshot })).status).toBe(409);
  expect((await c.inspect(0)).policy.audience).toBe("private");
});
it.each(["deleted_at", "taken_down_at", "transfer"])("rechecks the second site after %s", async change => {
  const c = await catalog(), second = c.sites[1].id;
  const body = { slugs: c.select(), changes: change === "transfer" ? open : mute };
  const { confirmation } = await reply(c.send(body));
  if (change === "transfer") await query("UPDATE sites SET owner_id=$1 WHERE id=$2", [(await catalog()).id, second]);
  else await query("UPDATE sites SET " + change + "=$1 WHERE id=$2", [Date.now(), second]);
  expect([403, 404]).toContain((await c.send({ ...body, confirmation })).status);
  expect((await c.inspect(0)).policy).toMatchObject({ audience: "private", comments: true });
});
it("withholds the whole write when an admin grant is withdrawn", async () => {
  const a = await catalog(), b = await catalog(), target = b.sites[0].id;
  await putUserSiteRole(query, target, a.id, "admin", null);
  const body = { changes: mute, slugs: [...a.select(1), ...b.select(1)] };
  const { confirmation } = await reply(a.send(body));
  await query("DELETE FROM role_bindings WHERE resource_site_id=$1 AND subject_user_id=$2", [target, a.id]);
  expect((await a.send({ ...body, confirmation })).status).toBe(403);
  expect((await a.inspect(0)).policy.comments).toBe(true);
});

it.each(["none", "mixed"])("declines organization access for %s and enables it for a member's document", async kind => {
  const c = await catalog(), org = createId("org");
  const offer = async (n: number) => (await reply(c.send({ slugs: c.select(n), changes: {} }))).canSelectOrganization;
  const changes = { audience: "tenant" };
  expect(await offer(1)).toBe(false);
  if (kind === "none") expect((await c.send({ slugs: c.select(1), changes })).status).toBe(400);
  await query("INSERT INTO tenants(id,name) VALUES($1,'Organization')", [org]);
  await query("INSERT INTO tenant_members(tenant_id,user_id) VALUES($1,$2)", [org, c.id]);
  await query("UPDATE users SET tenant_id=$1 WHERE id=$2", [org, c.id]);
  await query("UPDATE sites SET tenant_id=$1 WHERE id=$2", [org, c.sites[0].id]);
  expect(await offer(1)).toBe(true);
  expect(await offer(2)).toBe(false);
  if (kind === "mixed") expect((await c.send({ slugs: c.select(), changes })).status).toBe(400);
  for (const i of [0, 1]) expect((await c.inspect(i)).policy.audience).toBe("private");
  expect(await c.apply(changes, c.select(1))).toMatchObject({ updated: 1 });
});

it("keeps a passcode and the unselected site intact while editing comments", async () => {
  const c = await catalog(), protectedId = c.sites[1].id;
  await c.customize(0, "public");
  await c.customize(1, "passcode", false);
  const original = await c.inspect(2), code = await managedMainPasscode(protectedId);
  await reply(c.send({ slugs: c.select(), changes: mute }));
  expect((await c.inspect(0)).policy.comments).toBe(true);
  expect(await c.apply(mute)).toMatchObject({ updated: 1, applied: true, unchanged: 1, pending: 0 });
  expect((await c.inspect(0)).policy).toMatchObject({ audience: "public", ...mute });
  expect((await c.inspect(1)).policy).toMatchObject({ audience: "passcode", ...mute });
  expect(await managedMainPasscode(protectedId)).toBe(code);
  expect(await c.inspect(2)).toEqual(original);
  expect(await c.apply(mute)).toMatchObject({ updated: 0, unchanged: 2 });
  expect(await c.apply(open)).toMatchObject({ updated: 1, unchanged: 1 });
  expect((await c.inspect(0)).policy.audience).toBe("public");
  expect((await c.inspect(1)).policy.audience).toBe("anyone");
  expect((await getSite(protectedId))?.visibility).toBe("unlisted");
});
it("detaches only changed followers", async () => {
  const c = await catalog(), policy = { audience: "login", comments: true } as const;
  const change = (confirmation?: string) => scopeChange(c.request, null, { enabled: true, policy, confirmation });
  await change((await change()).confirmation);
  expect(await c.apply({ comments: true })).toMatchObject({ updated: 0, unchanged: 2 });
  expect((await c.inspect(0)).source).toBe("all");
  expect(await c.apply(mute)).toMatchObject({ updated: 2 });
  expect((await c.inspect(0)).source).toBe("manual");
  expect((await c.inspect(2)).source).toBe("all");
});
it("making the main link private preserves discussion, viewer and independent access", async () => {
  const c = await catalog(), { id, slug } = c.sites[0];
  await c.customize(0, "anyone");
  await query("UPDATE site_comment_settings SET main_policy='members',reader_access=0 WHERE site_id=$1", [id]);
  const reader = await upsertUser({ authProvider: "batch", providerSubject: createId("reader") });
  await putUserSiteRole(query, id, reader.id, "viewer", c.id);
  const { token } = await reply(independent(post(c.cookie, { policy: "public" }, {}, origin), { params: Promise.resolve({ slug }) }), 201);
  await c.apply({ audience: "private" });
  expect(await query("SELECT role_id FROM role_bindings WHERE resource_site_id=$1 AND subject_user_id=$2", [id, reader.id]))
    .toMatchObject([{ role_id: "viewer" }]);
  expect((await resolveShareAccess(new Request(origin), token)).ok).toBe(true);
  expect(await query("SELECT main_policy,reader_access FROM site_comment_settings WHERE site_id=$1", [id]))
    .toMatchObject([{ main_policy: "members", reader_access: 0 }]);
});

it.each([true, false])("requires a fresh confirmation for listInDiscover=%s", async listInDiscover => {
  const c = await catalog(), slugs = c.select();
  const listed = { ...open, listInDiscover: true };
  const before = await reply(c.send({ slugs, changes: listInDiscover ? open : listed }));
  if (!listInDiscover) expect(before.items.map((item: { after: { audience: string } }) => item.after.audience)).toEqual(["public", "public"]);
  expect((await c.send({ slugs, changes: { ...open, listInDiscover }, confirmation: before.confirmation })).status).toBe(409);
  for (const n of [0, 1, 2]) expect((await c.inspect(n)).policy.audience).toBe("private");
});
it("distinguishes omitted, enabled and disabled discovery", async () => {
  const c = await catalog(), unlist = { ...open, listInDiscover: false };
  await c.customize(0, "public");
  const listed = await c.inspect(0);
  expect(await c.apply(open)).toMatchObject({ updated: 1, unchanged: 1 });
  expect(await c.inspect(0)).toEqual(listed);
  expect((await c.inspect(1)).policy.audience).toBe("anyone");
  expect(await c.apply({ ...open, listInDiscover: true })).toMatchObject({ updated: 1, unchanged: 1 });
  expect((await c.inspect(1)).policy.audience).toBe("public");
  expect((await getSite(c.sites[1].id))?.visibility).toBe("public");
  expect(await c.apply(unlist)).toMatchObject({ updated: 2, unchanged: 0 });
  for (const n of [0, 1]) {
    expect((await c.inspect(n)).policy).toEqual({ audience: "anyone", comments: true });
    expect((await getSite(c.sites[n].id))?.visibility).toBe("unlisted");
  }
  expect(await c.apply(unlist)).toMatchObject({ updated: 0, unchanged: 2 });
  expect((await c.inspect(2)).policy.audience).toBe("private");
});
it.each([false, true])("avoids duplicate policy audits on retry with listing %s", async listInDiscover => {
  const { apply } = await catalog(), changes = { ...open, ...mute, listInDiscover };
  const first = await apply(changes), events = await log();
  expect(first.updated + first.pending).toBe(2);
  const retry = await apply(changes);
  expect(retry.updated).toBe(0);
  expect(retry.unchanged + retry.pending).toBe(2);
  expect(await log()).toHaveLength(events.length);
});

async function operator(role: "platform" | "tenant", count: number) {
  const c = await catalog(), sites = c.sites.slice(0, count);
  const { id, email } = await upsertUser({ authProvider: "batch", providerSubject: createId("manager"),
    email: createId("manager") + "@example.test", emailVerified: true });
  if (role === "platform") vi.stubEnv("RESLOPE_ADMIN_EMAILS", email!);
  else await putTenantAdmin(query, sites[0].tenantId, id, true, c.id);
  const { cookie } = await mintSession(new Request(origin), id);
  const audit = () => query(
    "SELECT tenant_id,actor_id,target_id,reason FROM rbac_audit WHERE action='site.management' AND actor_id=$1 ORDER BY target_id", [id]);
  const submit = (extra = {}, explained = true) => c.send({ slugs: c.select(count), changes: mute, ...extra },
    explained ? { cookie, "x-management-reason": reason } : { cookie });
  return { audit, id, submit, sites, catalog: c };
}

for (const role of ["platform", "tenant"] as const) {
  for (const count of [1, 2]) {
    const subject = role + " override on " + count + " sites";
    it.each([{ confirmation: "invalid" }, { expectedSnapshot: "stale" }])(subject + " rejects %j", async field => {
      const { submit, sites, audit } = await operator(role, count);
      expect((await submit(field)).status).toBe(409);
      expect(await audit()).toEqual([]);
      for (const site of sites) expect((await links.getSiteSharing(site)).policy.comments).toBe(true);
    });
    it(subject + " requires a reason", async () => {
      const { submit, audit } = await operator(role, count);
      const { confirmation } = await reply(submit());
      expect((await submit({ confirmation }, false)).status).toBe(403);
      expect(await audit()).toEqual([]);
    });
    it(subject + " records exactly one event per changed site", async () => {
      const { submit, sites, id, audit } = await operator(role, count);
      const { confirmation, snapshot } = await reply(submit());
      expect(await audit()).toEqual([]);
      for (const site of sites) expect((await links.getSiteSharing(site)).policy.comments).toBe(true);
      expect(await reply(submit({ confirmation, expectedSnapshot: snapshot }))).toMatchObject({ applied: true, updated: count });
      const rows = sites.map(site => ({ actor_id: id, target_id: site.id, tenant_id: site.tenantId, reason }));
      expect(await audit()).toEqual(rows.sort((left, right) => left.target_id.localeCompare(right.target_id)));
      for (const site of sites) expect((await links.getSiteSharing(site)).policy.comments).toBe(false);
      const retry = await reply(submit());
      expect(await reply(submit({ confirmation: retry.confirmation }))).toMatchObject({ updated: 0, unchanged: count });
      expect(await audit()).toEqual(rows);
    });
  }
}

it("does not record an override for an administrator's own site", async () => {
  const { sites, id, select, send } = await catalog();
  await putTenantAdmin(query, sites[0].tenantId, id, true, id);
  const submit = (extra = {}) => send({ slugs: select(1), changes: mute, ...extra }, { "x-management-reason": "Update my own site" });
  const { confirmation } = await reply(submit());
  expect(await reply(submit({ confirmation }))).toMatchObject({ updated: 1 });
  expect(await query("SELECT id FROM rbac_audit WHERE action='site.management' AND target_id=$1", [sites[0].id])).toEqual([]);
});

function failSecondWrite(actor?: string) {
  const original = links.setMainLink, observed: number[] = [];
  let calls = 0;
  vi.spyOn(links, "setMainLink").mockImplementation(async (...args) => {
    if (actor) {
      const events = await args[0]("SELECT id FROM rbac_audit WHERE action='site.management' AND actor_id=$1", [actor]);
      observed.push(events.length);
    }
    if (++calls === 2) throw new Error("Injected storage failure");
    return original(...args);
  });
  return observed;
}
it("rolls back both management reasons and policy changes on failure", async () => {
  const { submit, audit, sites, id, catalog: c } = await operator("tenant", 2);
  const { confirmation } = await reply(submit());
  const counts = failSecondWrite(id);
  expect((await submit({ confirmation })).status).toBe(500);
  expect(counts).toEqual([1, 2]);
  expect(await audit()).toEqual([]);
  expect(await query("SELECT id FROM rbac_audit WHERE action='sharing.main' AND target_id IN ($1,$2)", sites.map(s => s.id))).toEqual([]);
  for (const n of [0, 1, 2]) expect((await c.inspect(n)).policy.comments).toBe(true);
});
it.each([mute, { ...open, listInDiscover: true }, { ...open, listInDiscover: false }])(
  "restores all three sites and the audit count on failed write of %j", async changes => {
    const c = await catalog(), body = { slugs: c.select(), changes };
    if ("listInDiscover" in changes && !changes.listInDiscover) {
      for (const n of [0, 1]) await c.customize(n, "public");
    }
    const state = () => Promise.all([0, 1, 2].map(c.inspect));
    const before = await state(), events = await log();
    failSecondWrite();
    const { confirmation } = await reply(c.send(body));
    expect((await c.send({ ...body, confirmation })).status).toBe(500);
    expect(await state()).toEqual(before);
    expect(await log()).toHaveLength(events.length);
  },
);
