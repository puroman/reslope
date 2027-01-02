import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createId, UserCodeConflictError, type InsertAuditInput } from "@/lib/metadata-model";
import type { RbacTransaction } from "@/lib/rbac-store";
import type { OauthAuthorization, OauthToken } from "@/lib/types";
import { insertSite, insertVersion, inviteGuest, listGrants, revokeShare, saveSetting, uninviteGuest, updateSiteVisibility } from "./fixtures/stored";
import { queries as store } from "./fixtures/queries";

// One answer from both databases. `make test-pg` adds PostgreSQL.
const drivers = [["SQLite", "sqlite"]];
const databaseUrl = process.env.RESLOPE_DATABASE_URL;
if (databaseUrl) drivers.push(["PostgreSQL", "postgres"]);

describe.each(drivers)("metadata store on %s", (_name, driver) => {
  const dir = mkdtempSync(join(tmpdir(), "reslope-contract-"));
  beforeAll(async () => {
    vi.stubEnv("RESLOPE_DATA_DIR", dir);
    if (databaseUrl) {
      const url = new URL(databaseUrl);
      url.searchParams.set("options", "-c lock_timeout=5s"); // A method waiting for its own transaction fails instead of hanging.
      vi.stubEnv("RESLOPE_DATABASE_URL", url.href);
    }
    vi.stubEnv("RESLOPE_DB_DRIVER", driver);
  });
  afterAll(async () => {
    await store.closeDbForTests();
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  const addUser = (fields: { email?: string; displayName?: string } = {}) =>
    store.upsertUser({ authProvider: "contract", providerSubject: createId("sub"), emailVerified: true, ...fields });
  async function addSite(ownerId: string | null = null) {
    const id = createId("site");
    await insertSite({ id, slug: id.toLowerCase(), title: "Before", kind: "single", editToken: "before", visibility: "private" }, store.rbacQuery);
    if (ownerId) await store.rbacQuery("UPDATE sites SET owner_id=$1, tenant_id='init' WHERE id=$2", [ownerId, id]);
    return id;
  }

  describe("methods called inside an open transaction", () => {
    it("are undone with it", async () => {
      const id = await addSite();
      await expect(store.rbacTransaction(async () => {
        await store.softDeleteSite(id);
        throw new Error("undo");
      })).rejects.toThrow("undo");
      expect((await store.getSite(id))!.deletedAt).toBeNull();
    });

    it("see its unsaved changes, which nobody else does", async () => {
      const id = await addSite();
      let changed!: () => void, finish!: () => void;
      const change = new Promise<void>(resolve => { changed = resolve; }), hold = new Promise<void>(resolve => { finish = resolve; });
      const work = store.rbacTransaction(async q => {
        await q("UPDATE sites SET title='After' WHERE id=$1", [id]);
        expect((await store.getSite(id))!.title).toBe("After");
        changed();
        await hold;
        throw new Error("undo");
      });
      await Promise.race([change, work]);
      const outside = store.getSite(id);
      finish();
      expect((await outside)!.title).toBe("Before");
      await expect(work).rejects.toThrow("undo");
    });

    it("can change a row the transaction already holds", async () => {
      const id = await addSite();
      await store.rbacTransaction(async q => {
        await q("UPDATE sites SET title='After' WHERE id=$1", [id]);
        await store.softDeleteSite(id);
      });
      expect(await store.getSite(id)).toMatchObject({ title: "After", deletedAt: expect.any(Number) });
    });

    it("may overlap", async () => {
      const id = await addSite();
      const found = await store.rbacTransaction(q => Promise.all([store.getSite(id), store.listVersions(id), q("SELECT 1 AS one")]));
      expect(found).toEqual([expect.objectContaining({ id }), [], [{ one: 1 }]]);
    });
  });

  it("refuses a nested transaction and keeps the outer one", async () => {
    const id = await addSite();
    await store.rbacTransaction(async q => {
      await q("UPDATE sites SET title='After' WHERE id=$1", [id]);
      await expect(store.rbacTransaction(async () => {})).rejects.toThrow();
    });
    expect((await store.getSite(id))!.title).toBe("After");
  });

  it("holds the folder limit and gives every folder its own position under parallel saves", async () => {
    const { id: userId } = await addUser();
    const saved = await Promise.all(Array.from({ length: 20 }, (_, i) =>
      store.insertFolder({ id: createId("fld"), userId, name: `Folder ${i}`, createdAt: 1 }, 5)));
    expect(saved.filter(Boolean)).toHaveLength(5);
    const rows = await store.rbacQuery("SELECT sort FROM folders WHERE user_id=$1 ORDER BY sort", [userId]);
    expect(rows.map(row => Number(row.sort))).toEqual([0, 1, 2, 3, 4]);
  });

  it("files a site only when the site and the caller's folder exist, without breaking an open transaction", async () => {
    const [mine, theirs] = [await addUser(), await addUser()];
    const siteId = await addSite(), folder = createId("fld"), foreign = createId("fld");
    await store.insertFolder({ id: folder, userId: mine.id, name: "Mine", createdAt: 1 }, 5);
    await store.insertFolder({ id: foreign, userId: theirs.id, name: "Theirs", createdAt: 1 }, 5);
    const results = await store.rbacTransaction(async () => [
      await store.setFolderAssignment(mine.id, "missing", folder, 1),
      await store.setFolderAssignment(mine.id, siteId, foreign, 1),
      await store.setFolderAssignment(mine.id, siteId, folder, 1),
    ]);
    expect(results).toEqual([false, false, true]);
    expect(await store.listFolderAssignments(mine.id)).toEqual([{ siteId, slug: siteId.toLowerCase(), folderId: folder }]);
    expect(await store.setFolderAssignment(mine.id, siteId, null, 2)).toBe(true);
    expect(await store.listFolderAssignments(mine.id)).toEqual([]);
  });

  it("saves a first sign-in completely or not at all", async () => {
    const providerSubject = createId("sub");
    await store.rbacQuery("ALTER TABLE tenant_members RENAME TO tenant_members_away");
    try {
      await expect(store.upsertUser({ authProvider: "contract", providerSubject })).rejects.toThrow();
    } finally {
      await store.rbacQuery("ALTER TABLE tenant_members_away RENAME TO tenant_members");
    }
    expect(await store.rbacQuery("SELECT id FROM users WHERE provider_subject=$1", [providerSubject])).toEqual([]);
    expect(await store.upsertUser({ authProvider: "contract", providerSubject })).toMatchObject({ created: true, tenantId: "init" });
    expect(await store.upsertUser({ authProvider: "contract", providerSubject })).toMatchObject({ created: false, tenantId: "init" });
  });

  it("moves a verified account to its new sign-in and refreshes the profile", async () => {
    const email = `${createId("move")}@example.test`, logged = vi.spyOn(console, "info").mockImplementation(() => {});
    const old = await addUser({ email, displayName: "Old" });
    const next = { authProvider: "contract", providerSubject: createId("sub"), email: email.toUpperCase(), emailVerified: true, displayName: "New", migrateVerifiedEmail: true };
    expect(await store.upsertUser(next)).toMatchObject({ id: old.id, created: false, displayName: "New", email: next.email, providerSubject: next.providerSubject });
    expect(logged).toHaveBeenCalledExactlyOnceWith("[oidc-account-migration]", expect.stringContaining(old.providerSubject));
    expect((await store.upsertUser({ ...next, providerSubject: createId("sub"), emailVerified: false })).id).not.toBe(old.id);
    logged.mockRestore();
  });

  it("lists every site an owner has for the deployment administrator, whatever the tenant membership", async () => {
    const owner = await addUser({ email: `${createId("own")}@example.test` });
    const id = await addSite(owner.id);
    await store.rbacQuery("DELETE FROM tenant_members WHERE user_id=$1", [owner.id]);
    const query = { q: "", ownerId: owner.id, anonymousOnly: false, state: "live" as const, limit: 10, offset: 0 };
    const found = async (change = {}) => (await store.listSitesAdmin({ ...query, ...change })).rows.map(row => row.id);
    expect(await store.listSitesAdmin(query)).toMatchObject({ total: 1, rows: [{ id, ownerEmail: owner.email }] });
    expect(await found({ anonymousOnly: true })).toEqual([]);
    expect(await found({ q: "BEFORE" })).toEqual([id]);
    expect(await found({ q: "%" })).toEqual([]);
    expect(await found({ state: "taken_down" })).toEqual([]);
    await store.setSiteTakenDown(id, 1, "why");
    expect(await found({ state: "taken_down" })).toEqual([id]);
    expect(await found()).toEqual([id]);
    await store.softDeleteSite(id);
    expect(await found()).toEqual([]);
    expect(await found({ state: "deleted" })).toEqual([id]);
  });

  it("ignores case outside ASCII", async () => {
    const name = createId("Ä"), user = await addUser({ email: `${name}@example.test`, displayName: `Анна ${name}` });
    expect((await store.getUserByVerifiedEmail(user.email!.toLowerCase()))?.id).toBe(user.id);
    expect((await store.listUsersAdmin({ q: `АННА ${name}`, disabledOnly: false, sort: "recent", limit: 5, offset: 0 })).rows.map(row => row.id)).toEqual([user.id]);
  });

  describe("accounts", () => {
    const now = Date.now(), later = now + 60_000, day = 86_400_000;
    const token = (userId: string, fields: Partial<OauthToken> = {}): OauthToken => ({
      id: createId("tok"), kind: "refresh", grantId: createId("grant"), userId, clientId: "client", clientName: "App", scope: "read", resource: "https://x.test/mcp",
      grantCreatedAt: now, createdAt: now, expiresAt: later, absoluteExpiresAt: later, lastUsedAt: null, revokedAt: null, ...fields,
    });
    const request = (userId: string, fields: Partial<OauthAuthorization> = {}): OauthAuthorization => ({
      id: createId("req"), clientId: "client", clientName: "App", redirectUri: "https://x.test/back", scope: "read", state: "s", codeChallenge: "c",
      resource: "https://x.test/mcp", userId, codeHash: null, grantId: null, createdAt: now, expiresAt: later, approvedAt: null, consumedAt: null, grantExpiresAt: null, ...fields,
    });
    const addSession = async (userId: string, fields = {}) => {
      const id = createId("ses");
      await store.createSession({ id, userId, expiresAt: later, absoluteExpiresAt: later + 1, ...fields });
      return id;
    };
    const addToken = async (userId: string) => {
      const id = createId("pub");
      await store.insertPublishToken({ id, userId, name: "Laptop", createdAt: now });
      return id;
    };

    it("disables and enables an account once each", async () => {
      const { id } = await addUser();
      expect(await store.setUserDisabled(id, null, null)).toBe(false);
      expect(await store.setUserDisabled(id, 5, "why")).toBe(true);
      expect(await store.setUserDisabled(id, 6, "again")).toBe(false);
      expect(await store.getUser(id)).toMatchObject({ disabledAt: 5, disabledReason: "why", updatedAt: 5 });
      expect(await store.setUserDisabled(id, null, "ignored")).toBe(true);
      expect(await store.getUser(id)).toMatchObject({ disabledAt: null, disabledReason: null });
      expect(await store.getUser("missing")).toBeNull();
    });

    it("returns a whole account and only account fields", async () => {
      const email = `${createId("whole")}@example.test`;
      const { created, ...user } = await store.upsertUser({ authProvider: "contract", providerSubject: email, email, emailVerified: true, displayName: "Anne", avatarUrl: "https://x.test/a.png" });
      expect(created).toBe(true);
      expect(await store.getUser(user.id)).toStrictEqual({
        id: user.id, tenantId: "init", authProvider: "contract", providerSubject: email, email, emailVerified: true, displayName: "Anne", avatarUrl: "https://x.test/a.png",
        createdAt: user.createdAt, updatedAt: user.createdAt, lastLoginAt: user.createdAt, disabledAt: null, disabledReason: null,
      });
    });

    it("keeps, extends and revokes sessions", async () => {
      const [{ id: userId }, other] = [await addUser(), await addUser()], sid = createId("sid");
      const [first, second, third, foreign] = [await addSession(userId, { oidcSid: sid, ip: "::1", userAgent: "test" }), await addSession(userId), await addSession(userId), await addSession(other.id)];
      const saved = (await store.getSession(first))!;
      expect(saved).toStrictEqual({
        id: first, userId, oidcSid: sid, createdAt: saved.createdAt, expiresAt: later, absoluteExpiresAt: later + 1,
        lastSeenAt: saved.createdAt, revokedAt: null, ip: "::1", userAgent: "test",
      });
      expect(typeof saved.createdAt).toBe("number");
      await store.touchSession(first, later + 5, 7);
      expect(await store.getSession(first)).toMatchObject({ expiresAt: later + 5, lastSeenAt: 7 });
      expect(await store.revokeSessionsByOidcSid(sid)).toBe(1);
      expect(await store.revokeSessionsByOidcSid(sid)).toBe(0);
      await store.touchSession(first, later + 9, 9);
      expect(await store.getSession(first)).toMatchObject({ expiresAt: later + 5, lastSeenAt: 7, revokedAt: expect.any(Number) });
      expect(await store.revokeUserSessions(userId, second)).toBe(1);
      expect(await store.getSession(third)).toMatchObject({ revokedAt: expect.any(Number) });
      expect(await store.getSession(second)).toMatchObject({ revokedAt: null });
      expect(await store.revokeUserSessions(userId)).toBe(1);
      expect(await store.getSession(foreign)).toMatchObject({ revokedAt: null });
      expect(await store.getSession("missing")).toBeNull();
    });

    it("hands a sign-in flow out once, before it ends, and forgets old ones", async () => {
      const flow = (expiresAt: number) => ({ flowId: createId("flow"), verifier: "v", nonce: "n", returnTo: "/x", expiresAt });
      const [live, ended, old] = [flow(later), flow(now), flow(now - 2 * day)];
      for (const each of [old, ended, live]) await store.createOidcFlow(each);
      expect(await store.consumeOidcFlow(ended.flowId, now)).toBeNull();
      const used = await Promise.all([store.consumeOidcFlow(live.flowId, now), store.consumeOidcFlow(live.flowId, now)]);
      expect(used.filter(Boolean)).toStrictEqual([live]);
      const kept = await store.rbacQuery("SELECT flow_id FROM oidc_flows WHERE flow_id IN ($1, $2, $3)", [live.flowId, ended.flowId, old.flowId]);
      expect(kept.map(row => row.flow_id).sort()).toEqual([live.flowId, ended.flowId].sort());
    });

    it("lists and revokes only the owner's publishing tokens", async () => {
      const [{ id: userId }, other] = [await addUser(), await addUser()];
      const [first, second, third] = [await addToken(userId), await addToken(userId), await addToken(userId)];
      await store.touchPublishToken(first, 9);
      expect(await store.getPublishToken(first)).toStrictEqual({ id: first, userId, name: "Laptop", createdAt: now, lastUsedAt: 9, revokedAt: null, scopes: null, expiresAt: null });
      expect(await store.revokePublishToken(first, other.id)).toBe(false);
      expect(await store.revokePublishToken(first, userId)).toBe(true);
      expect(await store.revokePublishToken(first, userId)).toBe(false);
      await store.touchPublishToken(first, 10);
      expect(await store.getPublishToken(first)).toMatchObject({ lastUsedAt: 9, revokedAt: expect.any(Number) });
      expect((await store.listPublishTokens(userId)).map(row => row.id).sort()).toEqual([second, third].sort());
      expect(await store.getPublishToken("missing")).toBeNull();
    });

    it("redeems an approved application code once and reports its reuse", async () => {
      const [{ id: userId }, other] = [await addUser(), await addUser()];
      const [asked, declined, ended] = [request(userId), request(userId, { state: null }), request(userId, { expiresAt: now })];
      for (const each of [asked, declined, ended]) await store.insertOauthAuthorization(each);
      expect(await store.getOauthAuthorization(declined.id)).toStrictEqual(declined);
      const code = { codeHash: createId("code"), grantId: createId("grant"), expiresAt: now + 10 };
      expect(await store.approveOauthAuthorization(asked.id, other.id, code, now)).toBe(false);
      expect(await store.approveOauthAuthorization(ended.id, userId, { ...code, codeHash: "x" }, now)).toBe(false);
      expect(await store.approveOauthAuthorization(asked.id, userId, code, now)).toBe(true);
      expect(await store.approveOauthAuthorization(asked.id, userId, { ...code, codeHash: "y" }, now)).toBe(false);
      expect(await store.consumeOauthAuthorization(declined.id, now)).toBe(true);
      expect(await store.consumeOauthAuthorization(declined.id, now)).toBe(false);
      expect(await store.approveOauthAuthorization(declined.id, userId, { ...code, codeHash: "z" }, now)).toBe(false);
      expect(await store.redeemOauthCode(code.codeHash, now + 10)).toBeNull();
      const used = await Promise.all([1, 2, 3].map(at => store.redeemOauthCode(code.codeHash, now + at)));
      expect(used.map(each => each?.reused).sort()).toEqual([false, true, true]);
      expect(used.find(each => !each!.reused)!.authorization).toStrictEqual({ ...asked, ...code, approvedAt: now, consumedAt: expect.any(Number) });
      expect(await store.redeemOauthCode("unknown", now)).toBeNull();
    });

    it("saves application tokens together or not at all", async () => {
      const { id: userId } = await addUser();
      const [access, refresh] = [token(userId, { kind: "access", lastUsedAt: 3 }), token(userId)];
      await store.insertOauthTokens([access, refresh]);
      expect(await store.getOauthToken(access.id)).toStrictEqual(access);
      expect(await store.getOauthToken(refresh.id)).toStrictEqual(refresh);
      const next = token(userId);
      await expect(store.insertOauthTokens([next, refresh])).rejects.toThrow();
      expect(await store.getOauthToken(next.id)).toBeNull();
    });

    it("trades a refresh token once and reports its reuse", async () => {
      const { id: userId } = await addUser();
      const [refresh, access, ended] = [token(userId), token(userId, { kind: "access" }), token(userId, { expiresAt: now })];
      await store.insertOauthTokens([refresh, access, ended]);
      const used = await Promise.all([store.consumeOauthRefreshToken(refresh.id, now), store.consumeOauthRefreshToken(refresh.id, now)]);
      expect(used.map(each => each?.reused).sort()).toEqual([false, true]);
      expect(used[0]!.token).toStrictEqual({ ...refresh, revokedAt: now });
      expect(await store.consumeOauthRefreshToken(access.id, now)).toBeNull();
      expect(await store.consumeOauthRefreshToken(ended.id, now)).toBeNull();
    });

    it("lists applications that can still refresh and revokes by token, grant, client and person", async () => {
      const [{ id: userId }, other] = [await addUser(), await addUser()], grantId = createId("grant");
      const access = token(userId, { kind: "access", grantId });
      const older = token(userId, { grantCreatedAt: now - 5 }), otherClient = token(userId, { clientId: "second", grantCreatedAt: now - 9 }), ended = token(userId, { expiresAt: now });
      await store.insertOauthTokens([access, token(userId, { grantId }), older, otherClient, ended, token(other.id)]);
      await store.touchOauthToken(access.id, 42);
      const list = async () => (await store.listOauthConnections(userId, now)).map(row => row.id);
      expect((await store.listOauthConnections(userId, now))[0]).toStrictEqual({ id: grantId, clientId: "client", clientName: "App", scope: "read", connectedAt: now, lastUsedAt: 42 });
      expect(await list()).toEqual([grantId, older.grantId, otherClient.grantId]);
      expect(await store.revokeOauthToken(access.id, now)).toBe(true);
      expect(await store.revokeOauthToken(access.id, now)).toBe(false);
      await store.touchOauthToken(access.id, 43);
      expect(await store.getOauthToken(access.id)).toMatchObject({ lastUsedAt: 42, revokedAt: now });
      expect(await store.revokeOauthGrantsForClient(userId, "client", now, grantId)).toBe(2);
      expect(await list()).toEqual([grantId, otherClient.grantId]);
      expect(await store.revokeOauthGrant(grantId, now, other.id)).toBe(0);
      expect(await store.revokeOauthGrant(grantId, now, userId)).toBe(1);
      expect(await store.revokeOauthGrant(otherClient.grantId, now)).toBe(1);
      expect((await store.listOauthConnections(other.id, now))).toHaveLength(1);
    });

    it("ends every credential of one person and spares the others", async () => {
      const people = [await addUser(), await addUser()];
      const held = await Promise.all(people.map(async ({ id }) => {
        const access = token(id, { kind: "access" }), refresh = token(id), session = createId("session"), key = await addToken(id);
        await store.insertOauthTokens([access, refresh]);
        await store.createSession({ id: session, userId: id, expiresAt: later, absoluteExpiresAt: later });
        const device = { deviceCode: createId("dev"), userCode: createId("code"), createdAt: now, expiresAt: later };
        await store.insertDeviceGrant(device);
        expect(await store.approveDeviceGrant(device.userCode, id, now)).toBe(true);
        return async () => [
          (await store.getOauthToken(access.id))!.revokedAt, (await store.getOauthToken(refresh.id))!.revokedAt,
          (await store.getSession(session))!.revokedAt, (await store.getPublishToken(key))!.revokedAt,
          (await store.getDeviceGrant(device.deviceCode))?.status,
        ];
      }));
      await store.rbacTransaction(q => store.revokeCredentials(q, people[0].id, now));
      expect(await held[0]()).toEqual([now, now, now, now, undefined]);
      expect(await held[1]()).toEqual([null, null, null, null, "approved"]);
    });

    it("issues no session, key or device token to a disabled account", async () => {
      const { id: userId } = await addUser(), id = createId("session");
      const device = { deviceCode: createId("dev"), userCode: createId("code"), createdAt: now, expiresAt: later };
      await store.insertDeviceGrant(device);
      expect(await store.approveDeviceGrant(device.userCode, userId, now)).toBe(true);
      await store.setUserDisabled(userId, now, "Left");
      const session = { id, userId, expiresAt: later, absoluteExpiresAt: later };
      await expect(store.createSession(session)).rejects.toMatchObject({ statusCode: 401 });
      await expect(addToken(userId)).rejects.toMatchObject({ statusCode: 401 });
      expect(await store.redeemDeviceGrant(device.deviceCode, { id: createId("pub"), name: "Agent" }, now)).toBeNull();
      expect(await store.getSession(id)).toBeNull();
      expect(await store.listPublishTokens(userId)).toEqual([]);
      await store.setUserDisabled(userId, null, null);
      await store.createSession(session);
      expect(await store.getSession(id)).toMatchObject({ userId, revokedAt: null });
    });

    it("prunes ended requests, tokens and forgotten applications", async () => {
      await store.pruneOauth(now); // Rows that other tests left in a shared database.
      const { id: userId } = await addUser(), long = now - 100 * day, clients = { fresh: [now, null], unused: [now - 2 * day, null], recent: [long, now - 80 * day], connected: [long, long], forgotten: [long, long] } as const;
      const name = createId("app"), record = (id: string, [createdAt, lastUsedAt]: readonly [number, number | null]) =>
        ({ id: `${name}-${id}`, secretHash: null, name: "App", redirectUris: ["https://x.test/a", "https://x.test/b"], tokenEndpointAuthMethod: "none" as const, createdAt, lastUsedAt });
      for (const [id, times] of Object.entries(clients)) await store.insertOauthClient(record(id, times));
      expect(await store.getOauthClient(`${name}-recent`)).toStrictEqual(record("recent", clients.recent));
      const [live, justRevoked, longRevoked, ended] = [token(userId, { clientId: `${name}-connected` }), token(userId, { revokedAt: now - 6 * day }), token(userId, { revokedAt: now - 8 * day }), token(userId, { expiresAt: now - 8 * day })];
      await store.insertOauthTokens([live, justRevoked, longRevoked, ended]);
      const [open, old] = [request(userId), request(userId, { expiresAt: now - 2 * day })];
      for (const each of [open, old]) await store.insertOauthAuthorization(each);
      expect(await store.pruneOauth(now)).toBe(5);
      const found = async <T>(rows: { id: string }[], get: (id: string) => Promise<T | null>) => (await Promise.all(rows.map(row => get(row.id)))).map(Boolean);
      expect(await found([live, justRevoked, longRevoked, ended], id => store.getOauthToken(id))).toEqual([true, true, false, false]);
      expect(await found([open, old], id => store.getOauthAuthorization(id))).toEqual([true, false]);
      expect(await found(Object.keys(clients).map(id => ({ id: `${name}-${id}` })), id => store.getOauthClient(id))).toEqual([true, false, true, true, false]);
      await store.touchOauthClient(`${name}-fresh`, 8);
      expect((await store.getOauthClient(`${name}-fresh`))!.lastUsedAt).toBe(8);
    });

    it("turns an approved device into one publishing token", async () => {
      const { id: userId } = await addUser();
      const grant = (expiresAt = later) => ({ deviceCode: createId("dev"), userCode: createId("code"), createdAt: now, expiresAt });
      const [device, ended] = [grant(), grant(now)], redeem = () => store.redeemDeviceGrant(device.deviceCode, { id: createId("pub"), name: "Agent" }, now);
      for (const each of [device, ended]) await store.insertDeviceGrant(each);
      await expect(store.insertDeviceGrant({ ...grant(), userCode: device.userCode })).rejects.toBeInstanceOf(UserCodeConflictError);
      await expect(store.insertDeviceGrant({ ...grant(), deviceCode: device.deviceCode })).rejects.not.toBeInstanceOf(UserCodeConflictError);
      expect(await redeem()).toBeNull();
      expect(await store.approveDeviceGrant(ended.userCode, userId, now)).toBe(false);
      expect(await store.approveDeviceGrant(device.userCode, userId, now)).toBe(true);
      expect(await store.approveDeviceGrant(device.userCode, userId, now)).toBe(false);
      expect(await store.getDeviceGrant(device.deviceCode)).toStrictEqual({ ...device, status: "approved", userId, consumedAt: null, name: null, scopes: null, tokenExpiresAt: null });
      expect((await Promise.all([redeem(), redeem(), redeem()])).filter(Boolean)).toEqual([userId]);
      expect(await store.getDeviceGrant(device.deviceCode)).toMatchObject({ status: "consumed", consumedAt: now });
      expect(await store.listPublishTokens(userId)).toMatchObject([{ name: "Agent", createdAt: now }]);
    });

    it("keeps a device approval when its token cannot be saved", async () => {
      const { id: userId } = await addUser(), taken = await addToken(userId), device = { deviceCode: createId("dev"), userCode: createId("code"), createdAt: now, expiresAt: later };
      await store.insertDeviceGrant(device);
      await store.approveDeviceGrant(device.userCode, userId, now);
      await expect(store.redeemDeviceGrant(device.deviceCode, { id: taken, name: "Agent" }, now)).rejects.toThrow();
      expect(await store.getDeviceGrant(device.deviceCode)).toMatchObject({ status: "approved" });
    });

    it("withdraws access only after changes that already checked it", async () => {
      const { id: userId } = await addUser();
      const steps: string[] = [];
      let started!: () => void, finish!: () => void;
      const start = new Promise<void>(resolve => { started = resolve; }), hold = new Promise<void>(resolve => { finish = resolve; });
      const change = store.rbacTransaction(async () => { started(); await hold; steps.push("change"); });
      await start;
      const withdrawn = [
        store.revokeUserSessions(userId), store.revokeSessionsByOidcSid("x"), store.revokePublishToken("x", userId),
        store.revokeOauthToken("x", now), store.revokeOauthGrant("x", now), store.revokeOauthGrantsForClient(userId, "x", now, "y"),
        store.setUserDisabled(userId, now, null),
      ].map(each => each.then(() => { steps.push("withdrawn"); }));
      await new Promise(resolve => { setTimeout(resolve, 100); });
      finish();
      await Promise.all([change, ...withdrawn]);
      expect(steps).toEqual(["change", ...withdrawn.map(() => "withdrawn")]);
    });
  });

  describe("sites", () => {
    const now = Date.now();
    const addVersion = async (siteId: string, fields = {}) => {
      const id = createId("ver");
      await insertVersion({ id, siteId, entry: "index.html", fileCount: 1, byteSize: 5, source: "upload", ...fields }, store.rbacQuery);
      await store.rbacQuery("UPDATE sites SET current_version_id=$1 WHERE id=$2", [id, siteId]);
      return id;
    };
    const audit = (siteId: string, id = createId("aud")): InsertAuditInput => ({
      id, siteId, versionId: null, action: "claim", editorKind: "user", actorUserId: null, actorAnonId: "anon", method: "api", ip: "::1", userAgent: "test" });
    const slugs = (rows: { slug: string }[]) => rows.map(row => row.slug).sort();

    it("returns a whole site, version and log entry", async () => {
      const id = await addSite(), version = await addVersion(id, { capabilities: { data: true }, packageMeta: { kind: "x" } }), log = audit(id);
      const site = (await store.getSite(id))!;
      expect(site).toStrictEqual({
        id, tenantId: "anonymous", slug: id.toLowerCase(), title: "Before", kind: "single", visibility: "private", currentVersionId: version, editToken: "before", draft: false,
        ownerId: null, anonOwnerId: null, createdAt: site.createdAt, updatedAt: site.createdAt, deletedAt: null, purgedAt: null, takenDownAt: null, takenDownReason: null,
        officialVersionId: null, officialSetAt: null, officialSetBy: null, officialRevision: 0,
        lifecycleState: "active", lifecycleReason: null, lifecycleReplacementId: null, lifecycleRevision: 0,
      });
      expect(await store.getSiteBySlug(site.slug)).toStrictEqual(site);
      expect(await store.getVersion(version)).toStrictEqual({
        id: version, siteId: id, entry: "index.html", fileCount: 1, byteSize: 5, source: "upload", createdAt: expect.any(Number), capabilities: { data: true }, packageMeta: { kind: "x" } });
      await store.insertAudit(log);
      expect(await store.listAudit(id)).toStrictEqual([{ ...log, createdAt: expect.any(Number) }]);
      expect([await store.getSite("x"), await store.getSiteBySlug("x"), await store.getVersion("x")]).toEqual([null, null, null]);
    });

    it("keeps versions and log entries in the order they were saved, even within a millisecond", async () => {
      const id = await addSite(), clock = vi.spyOn(Date, "now").mockReturnValue(now), names = ["c", "a", "b"].map(name => `${name}-${createId("x")}`);
      for (const name of names) { await addVersion(id, { id: name }); await store.insertAudit(audit(id, name)); }
      clock.mockRestore();
      expect((await store.listVersions(id)).map(row => row.id)).toEqual([...names].reverse());
      expect((await store.listAudit(id, 2)).map(row => row.id)).toEqual([...names].reverse().slice(0, 2));
      expect(await store.countVersions(id)).toBe(3);
    });

    it("lists for each viewer what they own, share, or may discover", async () => {
      const [owner, guest] = [await addUser(), await addUser()], anonId = createId("anon");
      const [mine, open, draftless, unclaimed] = [await addSite(owner.id), await addSite(owner.id), await addSite(owner.id), await addSite()];
      const official = await addVersion(mine);
      for (const id of [mine, open, unclaimed]) await addVersion(id);
      await updateSiteVisibility(open, "public", store.rbacQuery);
      await store.rbacQuery("UPDATE sites SET official_version_id=$1 WHERE id=$2", [official, mine]);
      await store.rbacQuery("UPDATE sites SET anon_owner_id=$1 WHERE id=$2", [anonId, unclaimed]);
      await store.recordSiteOpen({ shareId: null, siteId: mine, userId: guest.id, anonId: null, ip: null, userAgent: null, viewedAt: now }, 0);
      const names = [mine, open, draftless, unclaimed].map(id => id.toLowerCase()), seen = async (viewer?: object, options?: object) =>
        slugs(await store.listSiteSummaries(viewer, options)).filter(slug => names.includes(slug));
      const [ownSlug, openSlug, , freeSlug] = names;
      expect(await seen()).toEqual([openSlug]);
      expect(await seen({ userId: guest.id })).toEqual([openSlug]);
      expect(await seen({ userId: owner.id })).toEqual([ownSlug, openSlug].sort());
      expect(await seen({ anonId })).toEqual([openSlug, freeSlug].sort());
      expect(await seen({ anonId }, { ownedOnly: true })).toEqual([freeSlug]);
      expect(await seen({ userId: guest.id, anonId }, { ownedOnly: true })).toEqual([]);
      const own = (await store.listSiteSummaries({ userId: owner.id }, { ownedOnly: true, withViews: true })).find(row => row.slug === ownSlug);
      expect(own).toStrictEqual({
        slug: ownSlug, title: "Before", kind: "single", visibility: "private", entry: "index.html", versionCount: 2, totalViews: 1, takenDownAt: null,
        officialVersionId: official, officialVersionNumber: 1, createdAt: expect.any(Number), updatedAt: expect.any(Number) });
      expect((await store.listSiteSummaries({ userId: guest.id }, { withViews: true })).find(row => row.slug === openSlug)).not.toHaveProperty("totalViews");
      expect(await store.listSiteSummaries({ userId: owner.id }, { limit: 1 })).toHaveLength(1);
      expect((await store.listSitesByOwner(owner.id)).find(row => row.slug === ownSlug)).toStrictEqual(own);
      expect(slugs(await store.listSitesByOwner(owner.id))).toEqual([ownSlug, openSlug].sort());
      const sharedWith = async (id: string) => slugs(await store.listSitesForCollaborator(id)).filter(slug => names.includes(slug)); // Other files share sites with the whole team.
      expect(await sharedWith(guest.id)).toEqual([]);
      await store.rbacQuery("INSERT INTO role_bindings (id, subject_type, subject_user_id, role_id, resource_type, resource_site_id, created_at, updated_at) VALUES ($1, 'user', $2, 'editor', 'site', $3, 1, 1)", [createId("rb"), guest.id, mine]);
      expect(await sharedWith(guest.id)).toEqual([ownSlug]);
      expect(await seen({ userId: guest.id })).toEqual([ownSlug, openSlug].sort());
      expect(await store.listAudienceExcludedUserIds(mine)).toEqual([guest.id]);
      await store.rbacQuery("DELETE FROM tenant_members WHERE user_id=$1", [owner.id]);
      expect(await store.listSitesByOwner(owner.id)).toEqual([]);
    });

    it("gives an unowned site to one active team member, with the log or not at all", async () => {
      const [user, disabled] = [await addUser(), await addUser()], id = await addSite(), used = audit(id);
      await store.setUserDisabled(disabled.id, 1, null);
      await store.insertAudit(used);
      expect(await store.claimSiteAudited(id, disabled.id, audit(id))).toBe(false);
      await expect(store.claimSiteAudited(id, user.id, used)).rejects.toThrow();
      expect(await store.getSite(id)).toMatchObject({ ownerId: null, editToken: "before" });
      const log = { id: createId("adm"), actorKind: "user" as const, actorUserId: user.id, action: "site.assign_owner" as const, targetKind: "site" as const, targetId: id, reason: "why", ip: null, createdAt: 5 };
      expect(await store.claimSiteAudited(id, user.id, audit(id), log)).toBe(true);
      expect(await store.getSite(id)).toMatchObject({ ownerId: user.id, tenantId: "init", editToken: "" });
      expect(await store.claimSiteAudited(id, user.id, audit(id))).toBe(false);
      expect(await store.listAudit(id)).toHaveLength(2);
      expect(await store.listAdminLog({ targetId: id, limit: 5 })).toStrictEqual([{ ...log, token: null }]);
      expect((await store.listAdminLog({ limit: 1 }))).toHaveLength(1);
      expect(await store.hasRecentAdminLog(user.id, "site.assign_owner", id, 5)).toBe(true);
      expect(await store.hasRecentAdminLog(user.id, "site.assign_owner", id, 6)).toBe(false);
    });

    it("takes a site down, deletes and restores it once each", async () => {
      const id = await addSite();
      expect(await store.setSiteTakenDown(id, null, null)).toBe(false);
      expect(await store.setSiteTakenDown(id, 7, "why")).toBe(true);
      expect(await store.setSiteTakenDown(id, 8, "again")).toBe(false);
      expect(await store.getSite(id)).toMatchObject({ takenDownAt: 7, takenDownReason: "why", updatedAt: 7 });
      expect(await store.setSiteTakenDown(id, null, null)).toBe(true);
      expect(await store.getSite(id)).toMatchObject({ takenDownAt: null, takenDownReason: null });
      expect(await store.restoreDeletedSite(id)).toBe(false);
      await store.softDeleteSite(id);
      const { deletedAt } = (await store.getSite(id))!;
      await store.softDeleteSite(id);
      expect((await store.getSite(id))!.deletedAt).toBe(deletedAt);
      expect(await store.setSiteTakenDown(id, 9, "gone")).toBe(false);
      expect((await store.listDeletedSitesBefore(deletedAt!, 100)).map(row => row.id)).toContain(id);
      expect((await store.listDeletedSitesBefore(1, 100)).map(row => row.id)).not.toContain(id);
      expect(await store.restoreDeletedSite(id)).toBe(true);
      await store.softDeleteSite(id);
      await store.rbacQuery("UPDATE sites SET purge_started_at=1 WHERE id=$1", [id]);
      expect(await store.restoreDeletedSite(id)).toBe(false);
      expect((await store.listDeletedSitesBefore(1, 100)).map(row => row.id)).toContain(id);
      const [anonymous, fresh] = [await addSite(), await addSite()];
      await store.rbacQuery("UPDATE sites SET anon_owner_id='a', updated_at=CASE WHEN id=$1 THEN 3 ELSE updated_at END WHERE id IN ($1, $2)", [anonymous, fresh]);
      expect((await store.expireAnonymousSites(4, now, 10)).map(row => [row.id, row.deletedAt])).toEqual([[anonymous, now]]);
    });

    it("keeps link secrets out of the owner's list and moves its revision with every grant", async () => {
      const [user, id, shareId] = [await addUser({ displayName: "Anne" }), await addSite(), createId("shr")];
      const share = await store.createShare({ id: shareId, siteId: id, token: "open", tokenHash: shareId, policy: "passcode", passcodeHash: "p", source: "manual", label: "L", createdBy: user.id, createdAnonId: null, expiresAt: 9 });
      const visible = { id: shareId, siteId: id, revision: 0, mode: "view", versionId: null, policy: "passcode", hasPasscode: true, source: "manual", label: "L", createdBy: user.id, createdAnonId: null, createdAt: share.createdAt, expiresAt: 9, revokedAt: null };
      expect(share).toStrictEqual(visible);
      expect(await store.listShares(id)).toStrictEqual([visible]);
      expect(await store.getShare(shareId)).toStrictEqual({ ...visible, token: "open", tokenHash: shareId, passcodeHash: "p" });
      expect((await store.getShareByTokenHash(shareId))?.id).toBe(shareId);
      const transaction: RbacTransaction = work => store.rbacTransaction(work);
      const revisions = async () => Object.values((await store.rbacQuery("SELECT revision, access_revision FROM site_shares WHERE id=$1", [shareId]))[0]);
      await inviteGuest(shareId, { userId: user.id }, null, transaction);
      await inviteGuest(shareId, { userId: user.id }, null, transaction);
      await inviteGuest(shareId, { email: "Ä@example.test" }, user.id, transaction);
      await inviteGuest(shareId, { email: "ä@EXAMPLE.test" }, user.id, transaction);
      expect(await revisions()).toEqual([2, 2]);
      expect((await listGrants(shareId, store.rbacQuery)).sort((a, b) => Number(a.userId === null) - Number(b.userId === null))).toStrictEqual([
        { userId: user.id, email: null, grantedBy: null, grantedAt: expect.any(Number) }, { userId: null, email: "Ä@example.test", grantedBy: user.id, grantedAt: expect.any(Number) }]);
      await uninviteGuest(shareId, { email: "ä@example.TEST" }, transaction);
      await uninviteGuest(shareId, { email: "ä@example.TEST" }, transaction);
      await uninviteGuest(shareId, { userId: user.id }, transaction);
      expect([await revisions(), await listGrants(shareId, store.rbacQuery)]).toEqual([[4, 4], []]);
      await revokeShare(shareId, 5, store.rbacQuery);
      await revokeShare(shareId, 6, store.rbacQuery);
      expect(await store.getShare(shareId)).toMatchObject({ revokedAt: 5, revision: 5 });
    });

    it("counts a reader once in a while, whichever way they came, and keeps the total after pruning", async () => {
      await Promise.all([store.pruneSiteViews(5000), store.pruneShareViews(5000)]); // Opens that other tests left in a shared database.
      const owner = await addUser(), id = await addSite(owner.id), shareId = createId("shr");
      await addVersion(id);
      await store.createShare({ id: shareId, siteId: id, tokenHash: shareId, policy: "public", passcodeHash: null, label: null, createdBy: null, createdAnonId: null, expiresAt: null });
      const open = (fields: object) => store.recordSiteOpen({ shareId: null, siteId: id, userId: null, anonId: null, ip: null, userAgent: "test", viewedAt: 100, ...fields }, 10);
      await Promise.all(Array.from({ length: 8 }, (_, i) => open({ userId: owner.id, shareId: i % 2 ? shareId : null })));
      await open({ anonId: "a", ip: "::1", shareId, viewedAt: 101 });
      await open({ anonId: "a", viewedAt: 111 });
      await open({ anonId: "a", viewedAt: 112 });
      await open({ ip: "::1", viewedAt: 120 });
      for (const viewedAt of [130, 131]) await open({ viewedAt });
      expect((await store.listSiteOpens(id, 3)).map(row => row.viewedAt)).toEqual([131, 130, 120]);
      expect((await store.listSiteOpens(id, 9)).find(row => row.viewedAt === 101)).toStrictEqual({ shareId, siteId: id, userId: null, anonId: "a", ip: "::1", userAgent: "test", viewedAt: 101 });
      const stats = (since: number, userIds: string[] = [], anonIds: string[] = []) => store.getSiteViewStats(id, since, { userIds, anonIds });
      expect(await stats(0)).toEqual({ opens: 6, uniqueViewers: 3, lastViewedAt: 131 });
      expect(await stats(111)).toEqual({ opens: 4, uniqueViewers: 2, lastViewedAt: 131 });
      expect(await stats(0, [owner.id, "x"], ["a"])).toEqual({ opens: 3, uniqueViewers: 1, lastViewedAt: 131 });
      expect(await stats(200)).toEqual({ opens: 0, uniqueViewers: 0, lastViewedAt: 131 });
      expect(await store.getSiteViewStats("missing", 0, { userIds: [], anonIds: [] })).toEqual({ opens: 0, uniqueViewers: 0, lastViewedAt: null });
      const pruned = [await store.pruneSiteViews(112), await store.pruneShareViews(112), await store.pruneSiteViews(125)];
      expect(pruned.reduce((a, b) => a + b)).toBe(4);
      expect(await store.listSiteOpens(id, 9)).toHaveLength(2);
      expect((await store.listSitesByOwner(owner.id))[0].totalViews).toBe(6);
    });

    it("prunes at most a thousand opens at a time, oldest first", async () => {
      await store.pruneSiteViews(5000);
      const id = await addSite(), left = () => store.rbacQuery("SELECT viewed_at FROM site_views WHERE site_id=$1 ORDER BY viewed_at", [id]);
      const add = async () => {
        for (const part of [0, 1, 2]) await store.rbacQuery(`INSERT INTO site_views (site_id, viewed_at) VALUES ${Array.from({ length: 401 }, (_, i) => `($1, ${part * 401 + i})`)}`, [id]);
      };
      await add();
      expect(await store.pruneSiteViews(5000)).toBe(1000);
      const newest = await left();
      expect([newest.length, Number(newest[0].viewed_at)]).toEqual([203, 1000]);
      expect(await store.pruneSiteViews(5000)).toBe(203);
      // Two at once skip each other's rows, so they may share them in any way. None is lost or counted twice.
      await add();
      const [one, other] = await Promise.all([store.pruneSiteViews(5000), store.pruneSiteViews(5000)]);
      expect(Math.max(one, other)).toBeLessThanOrEqual(1000);
      expect(one + other).toBe(1203);
      expect(await left()).toEqual([]);
      expect(await store.rbacQuery("SELECT opens FROM archived_view_counts WHERE site_id=$1", [id])).toEqual([{ opens: 2406 }]);
    });

    it.skipIf(driver !== "postgres")("resumes a legacy upload and leaves earlier receipt rows untouched on append", async () => {
      const versionId = createId("ver"), first = { relpath: "a", bytes: 1 }, next = { relpath: "b", bytes: 2 };
      await store.insertUploadSession({ versionId, siteId: "s", ownerKey: "legacy", files: [first], createdAt: 1 });
      const swap = (before: typeof first[], after: typeof first[]) => store.compareUploadSessionFiles(versionId, before, after);
      expect(await swap([first], [first, next])).toBe(true);
      const records = () => store.rbacQuery("SELECT xmin::text AS revision FROM upload_receipts WHERE version_id=$1 ORDER BY position", [versionId]);
      const original = await records();
      expect(original).toHaveLength(2);
      const files = [first, next, { relpath: "c", bytes: 3 }];
      expect(await swap([first, next], files)).toBe(true);
      expect((await records()).slice(0, 2)).toEqual(original);
      expect((await store.getUploadSessionRow(versionId))?.files).toEqual(files);
      expect(await swap(files, [next])).toBe(true);
      expect((await store.getUploadSessionRow(versionId))?.files).toEqual([next]);
      expect(await records()).toEqual([original[1]]);
      await store.deleteUploadSession(versionId);
      expect(await records()).toEqual([]);
    });

    it("swaps an upload's file list only from the state the caller saw", async () => {
      const file = (relpath: string) => ({ relpath, bytes: 1, sha256: "h" }), ownerKey = createId("own");
      const upload = { versionId: createId("ver"), siteId: "s", tenantId: "init", targetSlug: "t", title: "T", packageOptions: undefined, ownerKey, files: [file("a")], createdAt: 3 };
      await store.insertUploadSession(upload);
      expect(await store.getUploadSessionRow(upload.versionId)).toStrictEqual(upload);
      const swap = (before: object[], after: object[]) => store.compareUploadSessionFiles(upload.versionId, before as [], after as []);
      expect(await swap([], [file("b")])).toBe(false);
      expect((await Promise.all([1, 2, 3].map(n => swap([{ sha256: "h", bytes: 1, relpath: "a" }], [file(`${n}`)])))).filter(Boolean)).toHaveLength(1);
      expect(await swap([file("a")], [])).toBe(false);
      const { files } = (await store.getUploadSessionRow(upload.versionId))!;
      const swapFree = (lease: string) => store.compareUploadSessionFiles(upload.versionId, files, files, lease);
      expect(await swapFree("")).toBe(true);
      await store.rbacQuery("UPDATE upload_sessions SET package_lease='held',package_lease_until=$1 WHERE version_id=$2", [Date.now() + 60_000, upload.versionId]);
      expect([await swapFree(""), await swapFree("held"), await swap(files, files)]).toEqual([false, true, true]);
      expect(await store.compareUploadSessionFiles("missing", [], [])).toBe(false);
      expect(await store.listUploadSessionsForTarget(ownerKey, "t")).toHaveLength(1);
      expect(await store.listUploadSessionsForTarget(ownerKey, "x")).toEqual([]);
      expect((await store.listUploadSessionsBefore(4)).map(row => row.versionId)).toContain(upload.versionId);
      expect((await store.listUploadSessionsBefore(3)).map(row => row.versionId)).not.toContain(upload.versionId);
      await store.deleteUploadSession(upload.versionId);
      expect(await store.getUploadSessionRow(upload.versionId)).toBeNull();
    });

    it("lists one scope's settings by key", async () => {
      const scope = createId("scope");
      for (const [key, value] of [["b", "1"], ["a", "2"]]) await saveSetting(scope, key, value, "me", 5, store.rbacQuery);
      await saveSetting(createId("scope"), "c", "3", null, 5, store.rbacQuery);
      expect(await store.listSettings(scope)).toStrictEqual([{ scope, key: "a", value: "2", updatedAt: 5, updatedBy: "me" }, { scope, key: "b", value: "1", updatedAt: 5, updatedBy: "me" }]);
    });

    it("counts people, sites and stored bytes for the deployment administrator", async () => {
      const before = await store.adminOverview(), name = createId("Zoë");
      const user = await addUser({ displayName: name }), [live, gone, down, free] = [await addSite(user.id), await addSite(user.id), await addSite(user.id), await addSite()];
      for (const id of [live, gone, down, free]) await addVersion(id);
      await store.softDeleteSite(gone);
      await store.setSiteTakenDown(down, 1, null);
      await store.setUserDisabled(user.id, 1, null);
      expect(await store.adminOverview()).toStrictEqual({
        users: before.users + 1, disabledUsers: before.disabledUsers + 1, sites: before.sites + 3, anonymousSites: before.anonymousSites + 1,
        takenDownSites: before.takenDownSites + 1, deletedSites: before.deletedSites + 1, byteTotal: before.byteTotal + 20 });
      const find = async (fields: object) => (await store.listUsersAdmin({ q: name.toUpperCase(), sort: "recent", disabledOnly: false, limit: 5, offset: 0, ...fields })).rows;
      expect(await find({ disabledOnly: true })).toStrictEqual([{ ...(await store.getUser(user.id))!, siteCount: 2, byteTotal: 15 }]);
      for (const sort of ["storage", "sites"]) expect((await store.listUsersAdmin({ q: "", sort: sort as "sites", disabledOnly: false, limit: 1, offset: 0 })).rows).toHaveLength(1);
      expect(await find({ q: "%" })).toEqual([]);
    });
  });
});
