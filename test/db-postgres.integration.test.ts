import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import type { Pool } from "pg";
import { PostgresStore } from "@/lib/db-postgres";
import { createEditToken, createId, SlugConflictError, type InsertSiteInput } from "@/lib/metadata-model";
import { linkVisitor } from "@/lib/share";
import { listGuests } from "@/lib/sharing/links";
import { readSiteDataPointer, type UploadSiteDataSnapshot } from "@/lib/site-data-pointer";
import { queries as db } from "./fixtures/queries";
import { insertSite, insertVersion, inviteGuest, revokeShare, uninviteGuest, updateSiteVisibility } from "./fixtures/stored";
import { addVersionForTests, insertSiteWithVersionForTests } from "./publication-fixtures";
import { putUserSiteRole } from "./site-role";

// This suite exercises global retention. Supply a disposable PostgreSQL database.
const postgres = describe.skipIf(!process.env.RESLOPE_DATABASE_URL);
const sql = db.rbacQuery;
const instant = 1_700_000_000_000;
const account = (displayName?: string) => db.upsertUser({ authProvider: "test", providerSubject: randomUUID(), displayName });
const version = (siteId: string, source: "upload" | "edit" = "upload", byteSize = 10, fileCount = 1) =>
  ({ siteId, id: createId("ver"), source, fileCount, byteSize, entry: "index.html" });

beforeAll(() => { if (process.env.RESLOPE_DATABASE_URL) vi.stubEnv("RESLOPE_DB_DRIVER", "postgres"); });
afterAll(async () => {
  if (process.env.RESLOPE_DATABASE_URL) await db.closeDbForTests();
  vi.unstubAllEnvs();
});

async function page(overrides: Partial<InsertSiteInput> = {}, publish = false, bytes = 10) {
  const site: InsertSiteInput = {
    id: createId("site"), slug: randomUUID(), title: "Field notes", editToken: createEditToken(),
    kind: "single", visibility: "public", ...overrides,
  };
  const first = version(site.id, "upload", bytes);
  onTestFinished(async () => { await sql("DELETE FROM sites WHERE id=$1", [site.id]); });
  if (publish) await insertSiteWithVersionForTests(db, site, first);
  else await insertSite(site, sql);
  return { ...site, first };
}

function link(siteId: string, policy: "people" | "public" = "public", createdBy: string | null = null) {
  return db.createShare({ id: createId("shr"), siteId, policy, createdBy, tokenHash: randomUUID(),
    label: null, createdAnonId: null, expiresAt: null, passcodeHash: null });
}

async function replica() {
  const instance = new PostgresStore();
  onTestFinished(() => instance.close());
  await instance.init();
  return instance;
}

postgres("Connections and commits", () => {
  it("keeps the official version reference nullable through two starts", async () => {
    for (let i = 0; i < 2; i++) {
      const instance = new PostgresStore();
      try { await instance.init(); } finally { await instance.close(); }
    }
    expect(await sql("SELECT confdeltype FROM pg_constraint WHERE conrelid='sites'::regclass AND conname='sites_official_version_fk'"))
      .toEqual([{ confdeltype: "n" }]);
  });

  it("allows a query inside each of 24 competing access transactions", async () => {
    const instance = await replica();
    const pool = Reflect.get(instance, "pool") as Pool;
    pool.options.connectionTimeoutMillis = 1000;
    const jobs = Array.from({ length: 24 }, () => instance.rbacTransaction(async q => {
      await q("SELECT pg_sleep(0.025)");
      return instance.rbacQuery("SELECT id FROM sites WHERE id='missing-pool-test-site'");
    }));
    for (const result of await Promise.allSettled(jobs)) expect(result).toEqual({ status: "fulfilled", value: [] });
  });

  it("advances the transaction queue after rollback", async () => {
    const instance = await replica();
    const failure = new Error("stop the write");
    await expect(instance.rbacTransaction(async () => { throw failure; })).rejects.toBe(failure);
    expect(await instance.rbacTransaction(q => q("SELECT 1 AS ready"))).toEqual([{ ready: 1 }]);
  });

  it("exposes a setting to the shared cache only after commit", async () => {
    const scope = createId("scope");
    onTestFinished(async () => { await sql("DELETE FROM settings WHERE scope=$1", [scope]); });
    await db.rbacTransaction(async q => {
      await q("INSERT INTO settings(scope,key,value,updated_at) VALUES($1,'k','1',1)", [scope]);
      expect(await db.listSettings(scope)).toEqual([]);
    });
    expect(await db.listSettings(scope)).toHaveLength(1);
  });

  it("delivers the published version to a separate listener within three seconds", async () => {
    const events = await import("@/lib/site-events");
    const siteId = createId("site"), versionId = createId("ver");
    onTestFinished(events.closeSiteEventsForTests);
    const receive = vi.fn();
    const unsubscribe = events.subscribeSiteVersion(siteId, receive);
    onTestFinished(unsubscribe);
    expect(await events.siteVersionListenerReady()).toBe(true);
    events.notifySiteVersion(siteId, versionId);
    await vi.waitFor(() => expect(receive).toHaveBeenCalledWith({ siteId, versionId }), { timeout: 3000 });
  });
});

function gate() {
  let open!: () => void;
  const waiting = new Promise<void>(resolve => { open = resolve; });
  return { waiting, open };
}

async function dataset(kind: "replicas" | "snapshot" | "committed" = "committed") {
  const { id } = await page({ visibility: "private" });
  const snapshot = (n: number) => kind === "replicas" ? ({
    objectKey: `sites/${id}/_data/${n}-notes.sqlite`, sha256: (n === 1 ? "a" : "b").repeat(64),
    byteSize: 8192 * n, docCount: n, updatedBy: n === 1 ? "agent" : null,
  }) : ({
    objectKey: `sites/${id}/_data/${n}-${kind}.sqlite`, sha256: "a".repeat(64),
    byteSize: 4096, docCount: 1, updatedBy: kind === "snapshot" ? null : "agent",
  });
  const write = (upload: UploadSiteDataSnapshot) => db.lockAndAdvanceSiteDataPointer(id, upload);
  const advance = () => write(async (_, n) => snapshot(n));
  const read = () => readSiteDataPointer(sql, id);
  async function pause() {
    const started = gate(), resume = gate();
    const upload = vi.fn<UploadSiteDataSnapshot>(async (_, generation) => {
      started.open();
      await resume.waiting;
      return snapshot(generation);
    });
    const pending = write(upload);
    onTestFinished(async () => { resume.open(); await Promise.allSettled([pending]); });
    await Promise.race([started.waiting, pending]);
    return { upload, finish: resume.open, pending };
  }
  return { id, snapshot, read, advance, write, pause };
}

postgres("Committing site data", () => {
  it("serializes first writes across replicas and cascades the final generation", async () => {
    const { id, pause, snapshot, read } = await dataset("replicas");
    const other = await replica();
    const first = await pause();
    expect(first.upload).toHaveBeenCalledExactlyOnceWith(null, 1);
    const upload = vi.fn<UploadSiteDataSnapshot>(async () => snapshot(2));
    const second = other.lockAndAdvanceSiteDataPointer(id, upload);
    const results = Promise.allSettled([first.pending, second]);
    try {
      await vi.waitFor(async () => {
        const waiting = await sql(`SELECT pid FROM pg_stat_activity
          WHERE datname=current_database() AND wait_event='advisory' AND query LIKE 'SELECT pg_advisory_xact_lock(4127716,%'`);
        expect(waiting).toHaveLength(1);
      });
      expect(upload).not.toHaveBeenCalled();
      expect(await readSiteDataPointer(other.rbacQuery, id)).toBeNull();
    } finally { first.finish(); await results; }
    const pointer = (generation: number) => ({ ...snapshot(generation), generation, siteId: id, updatedAt: expect.any(Number) });
    expect(await first.pending).toEqual(pointer(1));
    expect(upload).toHaveBeenCalledExactlyOnceWith(await first.pending, 2);
    expect(await second).toEqual(pointer(2));
    expect(await read()).toEqual(await second);
    const stored = () => sql("SELECT generation FROM site_data WHERE site_id=$1", [id]);
    expect(await stored()).toEqual([{ generation: 2 }]);
    await sql("DELETE FROM sites WHERE id=$1", [id]);
    expect(await stored()).toEqual([]);
  });

  it("rejects a write from a metadata transaction even on another connection", async () => {
    const { id, snapshot } = await dataset();
    const other = await replica();
    await expect(db.rbacTransaction(() => other.lockAndAdvanceSiteDataPointer(id, async () => snapshot(1))))
      .rejects.toThrow("Site data writes cannot run inside a metadata transaction");
  });

  it("allows row locks during upload and abandons the write on deletion", async () => {
    const data = await dataset("snapshot");
    const original = await data.advance();
    const blocked = await data.pause();
    await db.rbacTransaction(async q => {
      await q("SET LOCAL lock_timeout = '1s'");
      await q("SELECT id FROM sites WHERE id=$1 FOR UPDATE", [data.id]);
      expect(await q("SELECT generation FROM site_data WHERE site_id=$1 FOR UPDATE", [data.id])).toEqual([{ generation: 1 }]);
      await q("UPDATE sites SET deleted_at=$1 WHERE id=$2", [Date.now(), data.id]);
    });
    expect(await data.read()).toBeNull();
    blocked.finish();
    expect(await blocked.pending).toBeNull();
    expect(await db.restoreDeletedSite(data.id)).toBe(true);
    expect(await data.read()).toEqual(original);
  });

  it.each([1, 2])("preserves the previous pointer when upload %i fails asynchronously", async generation => {
    const data = await dataset();
    const previous = generation === 1 ? null : await data.advance();
    if (generation === 2) expect(previous?.generation).toBe(1);
    const fail = vi.fn(async () => {
      expect(await data.read()).toEqual(previous);
      throw new Error("upload failed");
    });
    await expect(data.write(fail)).rejects.toThrow("upload failed");
    expect(fail).toHaveBeenCalledExactlyOnceWith(previous, generation);
    expect(await data.read()).toEqual(previous);
    if (!previous) expect(await sql("SELECT site_id FROM site_data WHERE site_id=$1", [data.id])).toEqual([]);
    expect(await data.advance()).toMatchObject({ generation });
  });

  it("rejects recursive uploads and releases the write lock", async () => {
    const data = await dataset();
    const previous = await data.advance();
    await expect(data.write(async (_, n) => {
      await data.advance();
      return { ...data.snapshot(n), updatedBy: null };
    })).rejects.toThrow("Site data writes cannot run inside a metadata transaction");
    expect(await data.read()).toEqual(previous);
    expect(await data.advance()).toMatchObject({ generation: 2 });
  });
});

postgres("Accounts and visibility", () => {
  it.each(["test", "oidc"])("reports one creation across three concurrent %s logins", async authProvider => {
    const providerSubject = randomUUID();
    const input = authProvider === "oidc"
      ? { providerSubject, authProvider, email: providerSubject + "@example.test", emailVerified: true, migrateVerifiedEmail: true }
      : { providerSubject, authProvider };
    const users = await Promise.all(Array.from({ length: 3 }, () => db.upsertUser(input)));
    expect(new Set(users.map(user => user.id)).size).toBe(1);
    expect(users.filter(user => user.created)).toHaveLength(1);
    if (authProvider === "oidc") expect(users.map(user => user.tenantId)).toEqual(["init", "init", "init"]);
  });

  it("maps concurrent new subjects to the earliest verified identity", async () => {
    const identity = { authProvider: "oidc", email: randomUUID() + "@example.test", emailVerified: true };
    const original = await db.upsertUser({ ...identity, providerSubject: randomUUID() });
    await sql("UPDATE users SET created_at=1 WHERE id=$1", [original.id]);
    await db.upsertUser({ ...identity, providerSubject: randomUUID() });
    const providerSubject = randomUUID();
    const login = () => db.upsertUser({ ...identity, providerSubject, migrateVerifiedEmail: true });
    for (const user of await Promise.all([login(), login(), login()])) {
      expect(user).toMatchObject({ id: original.id, created: false, providerSubject });
    }
  });

  async function unlisted() {
    const anonId = createId("anon");
    const { id, slug } = await page({ anonOwnerId: anonId }, true);
    const listed = async (viewer?: { anonId?: string; userId?: string }) =>
      (await db.listSiteSummaries(viewer)).some(summary => summary.slug === slug);
    expect(await listed()).toBe(true);
    await updateSiteVisibility(id, "unlisted", sql);
    return { id, slug, anonId, listed };
  }
  it.each(["no viewer", "empty viewer", "different browser", "other account"])("hides an unlisted page from %s", async who => {
    const { listed } = await unlisted();
    const viewer = who === "no viewer" ? undefined : who === "empty viewer" ? {}
      : who === "different browser" ? { anonId: "anon_other" } : { userId: (await account()).id };
    expect(await listed(viewer)).toBe(false);
  });

  it("moves listing rights from the original browser to the claimant", async () => {
    const { id, slug, anonId, listed } = await unlisted();
    expect(await listed({ anonId })).toBe(true);
    const userId = (await account()).id;
    expect(await sql("UPDATE sites SET owner_id=$1,tenant_id='init' WHERE id=$2 AND owner_id IS NULL RETURNING id", [userId, id])).toHaveLength(1);
    expect(await listed({ anonId })).toBe(false);
    expect(await listed({ userId })).toBe(true);
    expect((await db.listSitesByOwner(userId)).map(item => item.slug)).toContain(slug);
    const editor = (await account()).id;
    expect(await listed({ userId: editor })).toBe(false);
    await putUserSiteRole(sql, id, editor, "editor", userId);
    expect(await listed({ userId: editor })).toBe(true);
    await updateSiteVisibility(id, "public", sql);
    expect(await listed()).toBe(true);
  });
});

postgres("Publication records", () => {
  it("round-trips metadata, orders versions and drops deleted sites from listings", async () => {
    const { id, slug, title } = await page({ kind: "folder" });
    expect((await db.getSiteBySlug(slug))?.id).toBe(id);
    expect(await db.getSite(id)).toMatchObject({ title, createdAt: expect.any(Number) });
    const first = version(id, "upload", 100, 2), next = version(id, "edit", 200, 3);
    for (const item of [first, next]) {
      await insertVersion(item, sql);
      await sql("UPDATE sites SET current_version_id=$1 WHERE id=$2", [item.id, id]);
    }
    expect(await db.listVersions(id)).toMatchObject([next, first]);
    expect(await db.countVersions(id)).toBe(2);
    const summary = async () => (await db.listSiteSummaries()).find(row => row.slug === slug);
    expect(await summary()).toMatchObject({ entry: "index.html", versionCount: 2 });
    await db.softDeleteSite(id);
    expect((await db.getSite(id))!.deletedAt).not.toBeNull();
    expect(await summary()).toBeUndefined();
  });

  it("rejects a duplicate slug without repointing the original", async () => {
    const { id, slug, first } = await page({}, true);
    await expect(page({ slug }, true, 1)).rejects.toBeInstanceOf(SlugConflictError);
    expect(await db.getSiteBySlug(slug)).toMatchObject({ id, currentVersionId: first.id });
  });

  it("commits edits only while the site is live", async () => {
    const { id } = await page({}, true);
    const edit = version(id, "edit", 20), late = version(id, "edit", 1);
    expect(await addVersionForTests(db, "postgres", id, edit)).toBe("applied");
    expect((await db.getSite(id))?.currentVersionId).toBe(edit.id);
    await db.softDeleteSite(id);
    expect(await addVersionForTests(db, "postgres", id, late)).toBe("gone");
    expect(await db.getVersion(late.id)).toBeNull();
  });

  it("uses reverse insertion order to break audit timestamp ties", async () => {
    const id = createId("site");
    const order = ["c", "a", "h", "d", "b"].map(letter => "aud_" + id + letter);
    onTestFinished(async () => { await sql("DELETE FROM audit_log WHERE site_id=$1", [id]); });
    for (const row of order) {
      await sql("INSERT INTO audit_log(id,site_id,action,editor_kind,created_at) VALUES($1,$2,'share','anon',$3)", [row, id, instant]);
    }
    for (const rows of [await db.listAudit(id), await db.listAudit(id)]) {
      expect(new Set(rows.map(row => row.createdAt))).toEqual(new Set([instant]));
      expect(rows.map(row => row.id)).toEqual([...order].reverse());
      expect(rows.map(row => row.id)).not.toEqual([...order].sort().reverse());
    }
  });

  it("generates URL-safe management tokens", () => {
    expect(createEditToken()).toMatch(/^[A-Za-z0-9_-]{20,}$/);
  });

  async function upload() {
    const versionId = createId("ver"), targetSlug = createId("parent");
    await db.insertUploadSession({ versionId, targetSlug, ownerKey: "u:test", siteId: createId("site"), files: [], title: null, createdAt: Date.now() });
    onTestFinished(async () => { await db.deleteUploadSession(versionId); });
    return { versionId, targetSlug };
  }
  it.each(["wrong owner", "wrong parent"])("conceals the upload session for the %s", async mismatch => {
    const { targetSlug, versionId } = await upload();
    const list = db.listUploadSessionsForTarget;
    expect((await list("u:test", targetSlug)).map(row => row.versionId)).toEqual([versionId]);
    expect(await list(mismatch === "wrong owner" ? "u:other" : "u:test", mismatch === "wrong parent" ? "other-parent" : targetSlug)).toEqual([]);
  });
  it("chooses one competing chunk and compares the manifest independent of key order", async () => {
    const { versionId } = await upload();
    const append = (relpath: string) => db.compareUploadSessionFiles(versionId, [], [{ relpath, bytes: 1 }]);
    const winners = await Promise.all([append("a"), append("b")]);
    expect(winners.filter(Boolean)).toHaveLength(1);
    const files = (await db.getUploadSessionRow(versionId))!.files;
    expect(files).toEqual([{ relpath: winners[0] ? "a" : "b", bytes: 1 }]);
    expect(await db.compareUploadSessionFiles(versionId, files.map(file => ({ bytes: file.bytes, relpath: file.relpath })), [])).toBe(true);
  });
});

postgres("Sharing records", () => {
  it("returns a redacted receipt but resolves stored credentials by ID and hash", async () => {
    const createdBy = (await account("站长")).id;
    const { id: siteId } = await page({ ownerId: createdBy }, true);
    const secret = { tokenHash: randomUUID(), token: randomUUID(), passcodeHash: randomUUID() };
    const fields = { id: createId("shr"), siteId, createdBy, createdAnonId: null,
      label: "给客户的", expiresAt: instant, policy: "passcode", source: "publish" } as const;
    const receipt = await db.createShare({ ...fields, ...secret });
    expect(receipt).toMatchObject({ ...fields, createdAt: expect.any(Number), revokedAt: null, hasPasscode: true });
    for (const key of Object.keys(secret)) expect(receipt).not.toHaveProperty(key);
    expect(await db.getShare(fields.id)).toMatchObject(secret);
    expect((await db.getShareByTokenHash(secret.tokenHash))?.passcodeHash).toBe(secret.passcodeHash);
    await link(siteId, "people", createdBy);
    const login = await db.createShare({ id: createId("shr"), siteId, tokenHash: randomUUID(), policy: "login",
      label: null, passcodeHash: null, createdBy: null, createdAnonId: "anon_pgit", expiresAt: null });
    for (const time of [instant - 1000, instant + 1000]) await revokeShare(login.id, time, sql);
    expect((await db.getShare(login.id))?.revokedAt).toBe(instant - 1000);
    const order = async () => (await db.listShares(siteId)).map(item => item.id);
    const ids = await order();
    expect(ids).toHaveLength(3);
    expect(await order()).toEqual(ids);
  });

  it("finds nothing for an unknown token hash", async () => {
    expect(await db.getShareByTokenHash("pgit-token-nope")).toBeNull();
  });

  async function guestList() {
    const { id: ownerId } = await account("站长");
    const { id: siteId } = await page({ ownerId }, true);
    const { id } = await link(siteId, "people", ownerId);
    const invite = (person: { userId?: string; email?: string }) => inviteGuest(id, person, ownerId, db.rbacTransaction);
    const admitted = (userId: string) => linkVisitor({ userId }, async () => null, sql).isInvited(id);
    return { invite, admitted, siteId, id };
  }

  it("deduplicates accounts and case variants while retaining the first spelling", async () => {
    const { invite, admitted, siteId, id } = await guestList();
    const userId = (await account("受邀的人")).id;
    for (const person of [{ userId }, { userId }, { email: "Boss@Example.COM" }, { email: "boss@example.com" }]) await invite(person);
    const grants = (await listGuests(sql, siteId, id)).get(id)!;
    expect(grants).toHaveLength(2);
    expect(grants.find(item => item.userId === userId)?.displayName).toBe("受邀的人");
    expect(grants.find(item => item.email)).toMatchObject({ userId: null, email: "Boss@Example.COM", displayName: null });
    expect(await admitted(userId)).toBe(true);
  });
  it("refuses an invitation without either identity", async () => {
    const { id } = await guestList();
    await expect(inviteGuest(id, {}, null, db.rbacTransaction)).rejects.toThrow();
  });
  it.each([
    ["unverified", "BOSS@EXAMPLE.COM", false], ["missing", null, true], ["empty", "", true],
    ["different", "nobody@example.com", true], ["removed", "boss@example.com", true],
  ] as const)("denies a visitor whose email grant is %s", async (reason, email, verified) => {
    const { invite, admitted, id } = await guestList();
    await invite({ email: "Boss@Example.COM" });
    const visitor = (await account()).id;
    await sql("UPDATE users SET email='BOSS@EXAMPLE.COM',email_verified=TRUE WHERE id=$1", [visitor]);
    expect(await admitted(visitor)).toBe(true);
    await sql("UPDATE users SET email=$1,email_verified=$2 WHERE id=$3", [email, String(verified), visitor]);
    if (reason === "removed") await uninviteGuest(id, { email: "BOSS@EXAMPLE.COM" }, db.rbacTransaction);
    expect(await admitted(visitor)).toBe(false);
  });
});

postgres("Viewing history", () => {
  const anonymous = { userId: null, anonId: null, ip: null, userAgent: null, shareId: null };
  it("deduplicates simultaneous paths and retains lifetime totals across both pruning jobs", async () => {
    const anonId = createId("anon");
    const { id, slug } = await page({ anonOwnerId: anonId, visibility: "private" }, true, 1);
    const share = await link(id);
    const view = { ...anonymous, anonId: "reader", siteId: id, viewedAt: instant };
    const window = 1_800_000;
    const total = async () => (await db.listSiteSummaries({ anonId }, { ownedOnly: true, withViews: true }))[0].totalViews;
    await Promise.all(Array.from({ length: 24 }, (_, n) =>
      db.recordSiteOpen({ ...view, shareId: n % 3 ? share.id : null }, window)));
    expect(await db.listSiteOpens(id, 100)).toHaveLength(1);
    await db.recordSiteOpen({ ...view, shareId: share.id, viewedAt: instant + window + 1 }, window);
    expect(await db.listSiteOpens(id, 100)).toHaveLength(2);
    expect(await total()).toBe(2);
    const cutoff = instant + 2_000_000;
    await Promise.all([db.pruneSiteViews(cutoff), db.pruneShareViews(cutoff)]);
    expect(await db.listSiteOpens(id, 100)).toEqual([]);
    expect(await total()).toBe(2);
    await db.pruneShareViews(cutoff);
    expect(await total()).toBe(2);
    expect(await db.listSiteSummaries({}, { ownedOnly: true })).toEqual([]);
    await sql("INSERT INTO site_views(site_id,anon_id,viewed_at) SELECT $1,'batch',$2 FROM generate_series(1,1001)", [id, instant]);
    for (const expected of [1000, 1]) {
      expect(await db.pruneSiteViews(instant + 1)).toBe(expected);
      expect(await total()).toBe(1003);
    }
    const userId = (await account()).id;
    await sql("UPDATE sites SET owner_id=$1,tenant_id='init' WHERE id=$2", [userId, id]);
    expect((await db.listSiteSummaries({ userId }, { ownedOnly: true, limit: 1 })).map(row => row.slug)).toEqual([slug]);
    expect(await db.listSiteSummaries({ anonId }, { ownedOnly: true })).toEqual([]);
  });

  it("lists three types of link visitor and prunes strictly before the cutoff", async () => {
    const ownerId = (await account()).id;
    const { id: siteId } = await page({ ownerId }, true);
    const { id: shareId } = await link(siteId, "people", ownerId);
    const visitors = [{ userId: (await account()).id }, { anonId: "anon-pgit" }, {}];
    for (const [n, visitor] of visitors.entries()) {
      await db.recordSiteOpen({ ...anonymous, ...visitor, siteId, shareId, userAgent: "UA", ip: "10.0.0." + (n + 1), viewedAt: instant + n }, 0);
    }
    const rows = await db.listSiteOpens(siteId, 10);
    expect(rows.map(row => row.viewedAt)).toEqual([instant + 2, instant + 1, instant]);
    expect(rows[0]).toMatchObject({ shareId, siteId, userId: null, anonId: null, ip: "10.0.0.3" });
    expect(await db.listSiteOpens(siteId, 1)).toHaveLength(1);
    expect(await db.pruneShareViews(instant + 1)).toBe(1);
    expect(await db.pruneShareViews(instant + 3)).toBe(2);
    expect(await db.listSiteOpens(siteId, 10)).toEqual([]);
  });

  it("combines direct and shared visits while excluding the owner from statistics", async () => {
    const { id: siteId } = await page();
    const { id: shareId } = await link(siteId);
    const visitor = { anonId: "anon-pgv", ip: "10.1.0.1", userAgent: "UA" };
    for (const [n, details] of [{ ...visitor, shareId }, visitor, {}].entries()) {
      await db.recordSiteOpen({ ...anonymous, ...details, siteId, viewedAt: instant + n }, 0);
    }
    const recent = () => db.listSiteOpens(siteId, 10);
    const rows = await recent();
    expect(rows.map(row => row.shareId)).toEqual([null, null, shareId]);
    expect(rows.map(row => row.viewedAt)).toEqual([instant + 2, instant + 1, instant]);
    expect(await db.listSiteOpens(siteId, 1)).toHaveLength(1);
    const stats = (since: number, userIds: string[] = []) => db.getSiteViewStats(siteId, since, { userIds, anonIds: [] });
    const expected = { opens: 3, uniqueViewers: 1, lastViewedAt: instant + 2 };
    expect(await stats(instant - 1)).toEqual(expected);
    expect(await stats(instant + 3)).toEqual({ ...expected, opens: 0, uniqueViewers: 0 });
    const userId = "usr_pgit_owner";
    await db.recordSiteOpen({ ...anonymous, siteId, userId, viewedAt: instant + 5 * 86_400_000 }, 0);
    expect(await stats(instant - 1, [userId])).toEqual(expected);
    expect(await db.pruneSiteViews(instant + 2)).toBe(1);
    expect((await recent()).map(row => row.shareId)).toEqual([null, null, shareId]);
  });
});

postgres("Personal folders", () => {
  async function shelf() {
    const person = () => db.upsertUser({ authProvider: "t", providerSubject: randomUUID(), email: randomUUID() + "@example.test", emailVerified: true });
    const owner = (await person()).id, other = (await person()).id;
    const a = createId("fld"), b = createId("fld");
    const add = (id: string, name: string, createdAt: number, limit = 50) => db.insertFolder({ userId: owner, id, name, createdAt }, limit);
    expect(await add(a, "A", 1)).toBe(true);
    expect(await add(b, "B", 2)).toBe(true);
    onTestFinished(async () => { await sql("DELETE FROM folders WHERE user_id=$1", [owner]); });
    return { owner, other, a, b, add };
  }
  it("refuses a third folder at capacity and retains order", async () => {
    const { owner, add } = await shelf();
    expect(await add(createId("fld"), "C", 3, 2)).toBe(false);
    expect((await db.listFolders(owner)).map(row => [row.name, row.sort])).toEqual([["A", 0], ["B", 1]]);
  });
  it("keeps the owner's shelf out of other accounts", async () => {
    expect(await db.listFolders((await shelf()).other)).toEqual([]);
  });
  it("refuses assignment to someone else's folder", async () => {
    const { a, other } = await shelf();
    expect(await db.setFolderAssignment(other, (await page()).id, a, 3)).toBe(false);
  });
  it("refuses a rename from the wrong account", async () => {
    const { b, other, owner } = await shelf();
    expect(await db.renameFolder(b, other, "hijack", 4)).toBe(false);
    expect(await db.renameFolder(b, owner, "B2", 4)).toBe(true);
    expect((await db.listFolders(owner)).map(row => row.name)).toEqual(["A", "B2"]);
  });
  it("moves a site once, hides it while deleted and allows unfiling after restore", async () => {
    const { a, b, owner } = await shelf();
    const { id, slug } = await page();
    const files = () => db.listFolderAssignments(owner);
    expect(await db.setFolderAssignment(owner, id, a, 1)).toBe(true);
    expect(await db.setFolderAssignment(owner, id, b, 2)).toBe(true);
    expect(await files()).toMatchObject([{ siteId: id, slug, folderId: b }]);
    await db.softDeleteSite(id);
    expect(await files()).toEqual([]);
    await sql("UPDATE sites SET deleted_at=NULL WHERE id=$1", [id]);
    expect(await files()).toHaveLength(1);
    expect(await db.setFolderAssignment(owner, id, null, 5)).toBe(true);
    expect(await files()).toEqual([]);
  });
});
