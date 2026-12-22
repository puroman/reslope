import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as edit } from "@/lib/application/edit";
import { POST as create } from "@/lib/application/site-collection";
import { rbacQuery } from "@/lib/db";
import { getSite, listAudit, listVersions } from "@/lib/db-sites";
import { authorizePreview } from "@/lib/preview-access";
import { publicationPolicy } from "@/lib/publication-policy";
import { operationId, operationOwner, recordPublishedVersion } from "@/lib/publish-operation";
import { getReadableView } from "@/lib/read-view";
import { canReadVersion } from "@/lib/share";
import { createSite, editSite } from "@/lib/sites";
import { updateSiteVisibility } from "./fixtures/stored";
import { committed, testAudit } from "./helpers";

const origin = "https://concert.example.test";
const visitor = () => new Request(origin + "/api/view");
const opening = () => createSite({ mode: "paste", html: "<p>Overture</p>" });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function revise(slug: string) {
  return committed(await editSite(slug, { content: "<p>Finale</p>" }, testAudit())).version;
}

function project(versionId: string) {
  vi.spyOn(publicationPolicy, "readerSite").mockImplementation(async (_, site) => ({ ...site, currentVersionId: versionId }));
}

describe("The version a visitor may open", () => {
  it("serves an edit as soon as it commits by default", async () => {
    const { site } = await opening();
    const latest = await revise(site.slug);
    expect((await getReadableView(visitor(), site.slug))?.version.id).toBe(latest.id);
  });

  it("stops showing that edit once the site becomes private", async () => {
    const { site } = await opening();
    const latest = await revise(site.slug);
    expect(await getReadableView(visitor(), site.slug)).toMatchObject({ readable: true, version: { id: latest.id } });
    await updateSiteVisibility(site.id, "private");
    expect((await getReadableView(visitor(), site.slug))?.readable).toBe(false);
  });

  it("keeps the editor on the new version while readers see the opening programme", async () => {
    const { site, version } = await opening();
    const latest = await revise(site.slug);
    project(version.id);
    expect((await getReadableView(visitor(), site.slug))?.version.id).toBe(version.id);
    expect((await getSite(site.id))?.currentVersionId).toBe(latest.id);
  });

  async function withheld() {
    const created = await opening();
    vi.spyOn(publicationPolicy, "allowsRequestVersion").mockResolvedValue(false);
    return created;
  }

  it("refuses to issue a preview for a withheld version", async () => {
    const { site } = await withheld();
    expect(await authorizePreview(visitor(), site, null, false, "reader-binding")).toBeNull();
  });

  it("refuses an explicit request for a withheld version", async () => {
    const { site, version } = await withheld();
    expect(await canReadVersion(visitor(), site, version.id)).toBe(false);
  });

  it("withholds the reader view when the requested version is unavailable", async () => {
    const { site, version } = await withheld();
    expect(await authorizePreview(visitor(), site, null, false, "reader-binding")).toBeNull();
    expect(await canReadVersion(visitor(), site, version.id)).toBe(false);
    expect(await getReadableView(visitor(), site.slug)).toBeNull();
  });

  it.each(["allowsVersion", "allowsRequestVersion"] as const)("checks %s again on a return visit with a valid key", async gate => {
    const { site, version } = await createSite({ mode: "paste", html: "Act one", capabilities: { db: {} } });
    const current = await revise(site.slug);
    const live = (await getSite(site.id))!;
    project(version.id);
    const grant = await authorizePreview(visitor(), live, null, false, "reader-binding");
    expect(grant?.key).toBeTruthy();
    const visit = () => authorizePreview(visitor(), live, grant!.key!);
    expect(await visit()).toMatchObject({ versionId: version.id, readerBinding: "reader-binding" });
    if (gate === "allowsRequestVersion") {
      const rule = vi.spyOn(publicationPolicy, "allowsVersion").mockResolvedValue(false);
      expect(await visit()).toBeNull();
      rule.mockResolvedValue(true);
    }
    vi.spyOn(publicationPolicy, gate).mockResolvedValue(false);
    expect(await visit()).toBeNull();
    expect(live.currentVersionId).toBe(current.id);
  });
});

describe("A publisher fails after saving its result inside the transaction", () => {
  async function attempt(path: string, fields: object) {
    const key = randomUUID();
    vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "stage-manager");
    const request = new Request(origin + path, {
      method: "POST", body: JSON.stringify(fields),
      headers: { "idempotency-key": key, authorization: "Bearer stage-manager", "content-type": "application/json" },
    });
    const id = operationId(await operationOwner(request), key);
    const pending = { site: "", version: "" };
    // The handler converts thrown errors to 500, so check the transaction snapshot outside it.
    const recorded = vi.fn();
    vi.spyOn(publicationPolicy, "commitVersion").mockImplementation(async change => {
      pending.site = change.site.id;
      pending.version = change.versionId;
      if (change.creating) await change.publishOfficial();
      else await change.q("UPDATE sites SET title=$1 WHERE id=$2", ["Unsaved title", pending.site]);
      if (change.creating) await recordPublishedVersion(change.q, pending.site, pending.version, true);
      else await recordPublishedVersion(change.q, pending.site, pending.version);
      const [operation] = await change.q("SELECT state FROM publish_operations WHERE id=$1", [id]);
      const audit = await change.q("SELECT id FROM audit_log WHERE site_id=$1", [pending.site]);
      recorded({ creating: change.creating, state: operation.state, audits: audit.length });
      throw new Error("Programme rejected");
    });
    return {
      request, pending, recorded,
      async expectReleased() {
        const [row] = await rbacQuery("SELECT state,result,lease_until FROM publish_operations WHERE id=$1", [id]);
        expect(row).toMatchObject({ state: "running", result: null });
        expect(Number(row.lease_until)).toBe(0);
      },
    };
  }

  it("restores the title, version and audit history of an edited site", async () => {
    const { site, version } = await opening();
    const history = await listAudit(site.id);
    const editRequest = await attempt("/api/sites/" + site.slug + "/edit", { content: "Extra performance" });
    const response = await edit(editRequest.request, { params: Promise.resolve({ slug: site.slug }) });
    expect(response.status).toBe(500);
    expect(editRequest.recorded).toHaveBeenCalledExactlyOnceWith({ creating: false, state: "completed", audits: history.length + 1 });
    expect(editRequest.pending.site).toBe(site.id);
    expect(await getSite(site.id)).toMatchObject({ title: site.title, currentVersionId: version.id });
    expect(await listVersions(site.id)).toHaveLength(1);
    expect(await listAudit(site.id)).toEqual(history);
    await editRequest.expectReleased();
  });

  it("leaves no site, version, audit or comment settings after a refused creation", async () => {
    const { request, pending, recorded, expectReleased } = await attempt("/api/sites", {
      mode: "paste", html: "<h1>Premiere</h1>", official: true,
    });
    expect((await create(request)).status).toBe(500);
    expect(recorded).toHaveBeenCalledExactlyOnceWith({ creating: true, state: "completed", audits: 2 });
    expect(pending.site).toBeTruthy();
    expect(pending.version).toBeTruthy();
    expect(await getSite(pending.site)).toBeNull();
    expect(await rbacQuery("SELECT id FROM versions WHERE id=$1", [pending.version])).toEqual([]);
    expect(await rbacQuery("SELECT id FROM audit_log WHERE site_id=$1", [pending.site])).toEqual([]);
    expect(await rbacQuery("SELECT site_id FROM site_comment_settings WHERE site_id=$1", [pending.site])).toEqual([]);
    await expectReleased();
  });
});
