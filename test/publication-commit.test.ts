import pg from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiAuditContext, auditRow } from "@/lib/audit";
import * as authz from "@/lib/authz";
import { config } from "@/lib/config";
import { rbacQuery } from "@/lib/db";
import { getSite, getVersion, listAudit, listVersions, softDeleteSite } from "@/lib/db-sites";
import { flushAfterResponseForTests } from "@/lib/deferred-work";
import { createId, type InsertVersionInput } from "@/lib/metadata-model";
import { publicationPolicy } from "@/lib/publication-policy";
import { commitVersion, insertSiteWithVersion } from "@/lib/publication-service";
import { indexCurrentContent } from "@/lib/retrieval/content-index";
import * as events from "@/lib/site-events";
import { createSite, editSite, rollbackTo } from "@/lib/sites";
import { committed, readVersionFile, testAudit } from "./helpers";
import { setCurrentVersion } from "./publication-fixtures";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function programme(official = false) {
  const page = { mode: "paste", html: "<p>Overture</p>" } as const;
  const { site, version } = official
    ? await createSite({ ...page, official: true }, {}, testAudit())
    : await createSite(page);
  const request = new Request("http://localhost/api/sites", { headers: { "x-edit-token": site.editToken } });
  const actor = apiAuditContext(request, { kind: "legacy-token", anonId: null, userId: null });
  function build(siteId = site.id): InsertVersionInput {
    return { siteId, id: createId("ver"), source: "build", entry: "index.html", byteSize: 10, fileCount: 1, official: true };
  }
  const apply = (change: InsertVersionInput, expected?: string) =>
    commitVersion(change.siteId, change, auditRow(actor, change.siteId, change.id, "edit"), expected);
  const signal = vi.spyOn(events, "notifySiteVersion").mockImplementation(() => {});
  return { site, version, actor, build, apply, signal };
}

describe("What a committed version changes", () => {
  it("selects and announces only the winner of two official builds based on the same version", async () => {
    const { site, version, build, apply, signal } = await programme();
    const candidates = [build(), build()];
    const outcomes = await Promise.all(candidates.map(draft => apply(draft, version.id)));
    expect([...outcomes].sort()).toEqual(["applied", "stale"]);
    const winner = candidates[outcomes.indexOf("applied")];
    const loser = candidates[outcomes.indexOf("stale")];
    expect(await getSite(site.id)).toMatchObject({
      currentVersionId: winner.id, officialVersionId: winner.id, officialRevision: 1,
    });
    expect(await getVersion(loser.id)).toBeNull();
    expect(await listVersions(site.id)).toHaveLength(2);
    expect((await listAudit(site.id)).map(row => row.action)).toEqual(["official.set", "edit"]);
    expect(signal).toHaveBeenCalledExactlyOnceWith(site.id, winner.id);
  });

  it("undoes the official choice, build and audit if policy fails after designation", async () => {
    const { site, build, apply, signal } = await programme(true);
    const previous = await getSite(site.id);
    const history = await listAudit(site.id);
    const candidate = { ...build(), capabilities: { db: {} } };
    vi.spyOn(publicationPolicy, "commitVersion").mockImplementation(async change => {
      const [buildRow] = await change.q("SELECT capabilities FROM versions WHERE id=$1", [candidate.id]);
      expect(buildRow.capabilities).toBe('{"db":{}}');
      await change.publishOfficial();
      const [selected] = await change.q("SELECT official_version_id FROM sites WHERE id=$1", [site.id]);
      expect(selected.official_version_id).toBe(candidate.id);
      throw new Error("programme cancelled");
    });
    await expect(apply(candidate)).rejects.toThrow("programme cancelled");
    expect(await getVersion(candidate.id)).toBeNull();
    expect(await getSite(site.id)).toEqual(previous);
    expect(await listAudit(site.id)).toEqual(history);
    expect(signal).not.toHaveBeenCalled();
  });

  it("copies the opening version on rollback while leaving its official status in place", async () => {
    const { actor, site, version } = await programme(true);
    const changed = committed(await editSite(site.slug, { content: "Encore" }, actor));
    const restored = committed(await rollbackTo(site.slug, version.id, actor)).version;
    expect([version.id, changed.version.id]).not.toContain(restored.id);
    expect(restored.source).toBe("rollback");
    const html = (id: string) => readVersionFile(site.id, id, "index.html");
    expect(await html(restored.id)).toBe(await html(version.id));
    expect(await getSite(site.id)).toMatchObject({ currentVersionId: restored.id, officialVersionId: version.id });
    expect((await listAudit(site.id))[0]).toMatchObject({ versionId: restored.id, action: "rollback" });
  });

  it.each(["deleted", "missing"])("rejects a build for a %s site without recording an edit", async state => {
    const { site, apply, build, signal } = await programme();
    await softDeleteSite(site.id);
    signal.mockClear();
    const targets = state === "deleted" ? [site.id, createId("missing")] : [createId("missing")];
    for (const id of targets) {
      const draft = build(id);
      await expect(apply(draft)).rejects.toThrow("Site no longer exists");
      expect(await getVersion(draft.id)).toBeNull();
      expect(await rbacQuery("SELECT id FROM audit_log WHERE version_id=$1", [draft.id])).toEqual([]);
      expect(await indexCurrentContent(id, { versionId: draft.id })).toBe("stale");
    }
    expect(signal).not.toHaveBeenCalled();
  });
});

describe("Publication without an authorization request outside tests", () => {
  async function outside() {
    const { site, version, build } = await programme();
    vi.stubEnv("VITEST", "");
    const draft = build();
    async function unchanged() {
      expect(await getVersion(draft.id)).toBeNull();
      expect((await getSite(site.id))?.currentVersionId).toBe(version.id);
    }
    return { site, version, draft, unchanged };
  }

  it.each(["same", "different"])("refuses creation with a draft for the %s site", async match => {
    const { site, draft, unchanged } = await outside();
    const id = createId("site");
    await expect(insertSiteWithVersion({ ...site, id, slug: createId("slug") }, match === "same" ? { ...draft, siteId: id } : draft))
      .rejects.toThrow("authorizationRequest is required");
    await unchanged();
  });

  it("refuses an update without an audit", async () => {
    const { site, draft, unchanged } = await outside();
    await expect(commitVersion(site.id, draft)).rejects.toThrow("authorizationRequest is required");
    await unchanged();
  });

  it("refuses an audited update even when the expected version matches", async () => {
    const { site, version, draft, unchanged } = await outside();
    const audit = auditRow(testAudit(), site.id, draft.id, "edit");
    await expect(commitVersion(site.id, draft, audit, version.id)).rejects.toThrow("authorizationRequest is required");
    await unchanged();
  });

  it("keeps the same draft unpublished across every refusal, including the fixture shortcut", async () => {
    const { site, version, draft, unchanged } = await outside();
    const other = { ...site, id: createId("site"), slug: createId("slug") };
    const refusal = "authorizationRequest is required";
    await expect(insertSiteWithVersion(other, draft)).rejects.toThrow(refusal);
    await expect(commitVersion(site.id, draft)).rejects.toThrow(refusal);
    const audit = auditRow(testAudit(), site.id, draft.id, "edit");
    await expect(commitVersion(site.id, draft, audit, version.id)).rejects.toThrow(refusal);
    await expect(setCurrentVersion(site.id, draft.id)).rejects.toThrow("Publication requires an authorizationRequest");
    await unchanged();
  });
});

describe.skipIf(config.dbDriver !== "postgres")("Publication and deletion on separate connections", () => {
  async function race() {
    const plan = await programme();
    await flushAfterResponseForTests();
    const connection = new pg.Client({ connectionString: config.databaseUrl });
    await connection.connect();
    const [{ pid }] = (await connection.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows;
    const remove = () => connection.query("UPDATE sites SET deleted_at=$1 WHERE id=$2", [Date.now(), plan.site.id]);
    return { ...plan, connection, remove, pid, draft: plan.build() };
  }

  it("blocks deletion until the publisher has finished checking permissions and committed", async () => {
    const { connection, pid, site, draft, signal, remove, apply } = await race();
    let resume!: () => void;
    const paused = new Promise<void>(resolve => { resume = resolve; });
    const check = authz.requirePermission;
    const permission = vi.spyOn(authz, "requirePermission").mockImplementation(async (...args) => {
      await paused;
      return check(...args);
    });
    const result = apply(draft);
    let deletion: ReturnType<typeof remove> | undefined;
    try {
      await vi.waitFor(() => expect(permission).toHaveBeenCalled());
      expect(await getVersion(draft.id)).toBeNull();
      deletion = remove();
      await vi.waitFor(async () => {
        const [session] = await rbacQuery("SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1", [pid]);
        expect(session.wait_event_type).toBe("Lock");
      });
      expect(signal).not.toHaveBeenCalled();
      resume();
      expect(await result).toBe("applied");
      await deletion;
      const updated = (await getSite(site.id))!;
      expect(updated.currentVersionId).toBe(draft.id);
      expect(updated.deletedAt).not.toBeNull();
      expect(signal).toHaveBeenCalledExactlyOnceWith(site.id, draft.id);
    } finally {
      resume();
      await Promise.allSettled([result, deletion]);
      await connection.end();
    }
  });

  it("rejects the waiting publisher when deletion acquired the lock first", async () => {
    const { connection, site, version, draft, apply, signal, remove, pid } = await race();
    const history = await listAudit(site.id);
    let outcome: Promise<unknown> | undefined;
    try {
      await connection.query("BEGIN");
      await remove();
      outcome = apply(draft).catch(error => error);
      await vi.waitFor(async () => {
        const waiting = await rbacQuery(
          "SELECT query FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1=ANY(pg_blocking_pids(pid))", [pid],
        );
        expect(waiting.some(row => /SELECT \* FROM sites .*FOR UPDATE/.test(String(row.query)))).toBe(true);
      });
      expect(await getVersion(draft.id)).toBeNull();
      expect(signal).not.toHaveBeenCalled();
      await connection.query("COMMIT");
      expect(await outcome).toMatchObject({ message: "Site no longer exists" });
      expect(await getVersion(draft.id)).toBeNull();
      expect(await listVersions(site.id)).toHaveLength(1);
      expect(await listAudit(site.id)).toEqual(history);
      const deleted = (await getSite(site.id))!;
      expect(deleted).toMatchObject({ currentVersionId: version.id, officialVersionId: null });
      expect(deleted.deletedAt).not.toBeNull();
      expect(signal).not.toHaveBeenCalled();
    } finally {
      await connection.query("ROLLBACK");
      await outcome;
      await connection.end();
    }
  });
});
