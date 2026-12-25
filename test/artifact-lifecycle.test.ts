import { describe, expect, it } from "vitest";
import { rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createShare } from "@/lib/db-shares";
import { getSite, listAudit } from "@/lib/db-sites";
import { createId } from "@/lib/metadata-model";
import { createSite, editSite, replaceSiteContent } from "@/lib/sites";
import { apiAuditContext } from "@/lib/audit";
import { setArtifactLifecycle } from "@/lib/artifact-lifecycle";
import { flushAfterResponseForTests as flushTextIndexForTests } from "@/lib/deferred-work";
import { hashToken } from "@/lib/share";
import { publicationRoutes } from "../apps/api/src/http/publication-routes";
import { ReslopeClient } from "../cli/src/client";
import { committed, testAudit } from "./helpers";

describe("artifact lifecycle storage", () => {
  it("defaults to active and keeps retirement independent of version writes", async () => {
    const artifact = await createSite({ mode: "paste", html: "Original", official: true }, {}, testAudit());
    const initial = await getSite(artifact.site.id);
    expect(initial).toMatchObject({ lifecycleState: "active", lifecycleRevision: 0 });
    await rbacQuery("UPDATE sites SET lifecycle_state='retired', lifecycle_reason=$1, lifecycle_revision=1 WHERE id=$2", ["Historical reference", artifact.site.id]);
    await editSite(artifact.site.slug, { content: "A newer version" }, testAudit());
    const retired = await getSite(artifact.site.id);
    expect(retired).toMatchObject({ lifecycleState: "retired", lifecycleReason: "Historical reference", lifecycleRevision: 1, officialVersionId: artifact.version.id });
    expect(retired?.currentVersionId).not.toBe(artifact.version.id);
  });

  it("rejects unknown states at the database boundary", async () => {
    const artifact = await createSite({ mode: "paste", html: "Original" });
    await expect(rbacQuery("UPDATE sites SET lifecycle_state='obsolete' WHERE id=$1", [artifact.site.id])).rejects.toThrow(/check constraint/i);
  });

  it("grants lifecycle management to the same roles as Official", async () => {
    const roles = (permission: string) => rbacQuery(
      "SELECT role_id FROM role_permissions WHERE permission_code=$1 ORDER BY role_id", [permission],
    );
    const official = await roles("site.version.official.manage");
    expect(official).toContainEqual({ role_id: "site-admin" });
    expect(official).toContainEqual({ role_id: "editor" });
    expect(official).not.toContainEqual({ role_id: "commenter" });
    expect(await roles("site.lifecycle.manage")).toEqual(official);
  });
});

describe("artifact status HTTP and client contract", () => {
  const base = "http://localhost";
  const app = publicationRoutes(new AbortController().signal);
  const request = (path: string, init?: RequestInit) => app.fetch(new Request(base + path, init));

  it("preserves latest and fixed reads and gives clients the exact Official reference", async () => {
    const { site, version: official } = await createSite({ mode: "paste", title: "Status example", html: "Approved shapes", official: true }, {}, testAudit());
    const { version: latest } = committed(await editSite(site.slug, { content: "Proposed shapes" }, testAudit()));
    const client = new ReslopeClient({ baseUrl: base, fetch: async (input, init) => app.fetch(new Request(input, init)) });
    const item = `/api/v1/artifacts/${site.slug}`;
    const http = await (await request(item)).json();
    expect(http.version.id).toBe(latest.id);
    expect(http.status).toMatchObject({ official: { versionId: official.id, number: 1 }, recommended: { slug: site.slug, versionId: official.id, basis: "official" }, selected: { role: "latest", number: 2 } });
    expect((await (await request(item + "?version=" + official.id)).json()).status.selected).toEqual({ versionId: official.id, role: "official", number: 1 });
    expect((await client.getSite(site.slug)).status).toEqual(http.status);
    expect((await client.readText(site.slug)).versionId).toBe(latest.id);
    expect(await client.readText(http.status.recommended.slug, { versionId: http.status.recommended.versionId })).toMatchObject({ versionId: official.id, text: "Approved shapes" });

    const token = createId("token");
    await createShare({ id: createId("share"), siteId: site.id, tokenHash: hashToken(token), policy: "public", mode: "view", versionId: latest.id, passcodeHash: null, label: null, createdBy: null, createdAnonId: null, expiresAt: null });
    const fixed = await (await request(item + "/text", { headers: { "x-artifact-share": token } })).json();
    expect(fixed).toMatchObject({ versionId: latest.id, status: { official: null, selected: { versionId: latest.id } } });
    expect(fixed.status.revision).toBeUndefined();
    const listed = await (await request(item + "/official", { headers: { "x-artifact-share": token } })).json();
    expect(listed.versions, "the link shows the number already").toEqual([expect.objectContaining({ id: latest.id, number: fixed.status.selected.number })]);
  });

  it("returns a conflict snapshot and redacts a replacement that became unlisted", async () => {
    const { site } = await createSite({ mode: "paste", html: "Old design" });
    const { site: target } = await createSite({ mode: "paste", html: "New design" });
    const path = `/api/v1/artifacts/${site.slug}`;
    const write = (body: unknown) => request(path + "/lifecycle", { method: "PUT", body: JSON.stringify(body), headers: { "content-type": "application/json", "x-edit-token": site.editToken } });
    const saved = await write({ state: "superseded", replacementSlug: target.slug, reason: "Use the new design", expectedRevision: 0 });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ status: { revision: 1, lifecycle: { state: "superseded", replacement: { slug: target.slug } } } });
    const conflict = await write({ state: "retired", expectedRevision: 0 });
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({ code: "lifecycle_conflict", status: { revision: 1 } });
    await rbacQuery("UPDATE sites SET visibility='unlisted' WHERE id=$1", [target.id]);
    const response = await request(path + "/text");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const { status } = await response.json();
    expect(status.lifecycle).toEqual({ state: "superseded" });
    expect(status.recommended).toBeNull();
    expect(status.revision).toBeUndefined();
  });

  it("ranks Official before the result limit and excludes shared drafts by default", async () => {
    const marker = "lifecyclecataloguecheck";
    const { site: active } = await createSite({ mode: "paste", title: marker, html: marker, official: true }, {}, testAudit());
    const { site: draft } = await createSite({ mode: "paste", title: marker, html: marker, draft: true });
    const { site: retired } = await createSite({ mode: "paste", title: marker, html: marker });
    await rbacQuery("UPDATE sites SET lifecycle_state='retired' WHERE id=$1", [retired.id]);
    await flushTextIndexForTests();
    const search = async (options: string) => (await (await request(`/api/v1/search?q=${marker}${options}`)).json()).results;
    expect((await search("&limit=1")).map((result: { slug: string }) => result.slug)).toEqual([active.slug]);
    expect((await search("")).map((result: { slug: string }) => result.slug)).toEqual([active.slug, retired.slug]);
    expect((await search("&include_drafts=1")).map((result: { slug: string }) => result.slug)).toEqual([active.slug, draft.slug, retired.slug]);
    const catalogue = await (await request("/api/v1/artifacts")).json();
    const entries = catalogue.sites.filter((result: { slug: string }) => [active.slug, draft.slug, retired.slug].includes(result.slug));
    expect(entries.map((result: { slug: string }) => result.slug)).toEqual([active.slug]);
    expect(entries[0].status).toMatchObject({
      official: { versionId: active.currentVersionId, number: 1 },
      recommended: { slug: active.slug, versionId: active.currentVersionId, basis: "official" },
    });
    await editSite(draft.slug, { content: marker }, testAudit());
    expect((await getSite(draft.id))?.draft).toBe(true);
    const { version } = committed(await replaceSiteContent(draft.slug, { mode: "paste", html: marker, official: true }, testAudit()));
    expect(await getSite(draft.id)).toMatchObject({ draft: false, lifecycleRevision: 1, officialVersionId: version.id });
  });
});

describe("changing artifact lifecycle", () => {
  function context(editToken?: string) {
    return apiAuditContext(new Request("http://localhost/api/v1/artifacts", {
      method: "PUT", headers: editToken ? { "x-edit-token": editToken } : {},
    }), { kind: "legacy-token", userId: null, anonId: null });
  }

  it("requires management and guards revisions without creating versions", async () => {
    const { site, version } = await createSite({ mode: "paste", html: "Original", official: true }, {}, testAudit());
    const retire = { state: "retired", reason: "Historical", expectedRevision: 0 } as const;
    await expect(setArtifactLifecycle(site.id, retire, context())).rejects.toMatchObject({ statusCode: 403 });
    const manager = context(site.editToken);
    const saved = await setArtifactLifecycle(site.id, retire, manager);
    expect(saved).toMatchObject({ lifecycleState: "retired", lifecycleRevision: 1, currentVersionId: version.id, officialVersionId: version.id });
    await expect(setArtifactLifecycle(site.id, retire, manager)).resolves.toMatchObject({ lifecycleRevision: 1 });
    await expect(setArtifactLifecycle(site.id, { state: "active", expectedRevision: 0 }, manager)).rejects.toMatchObject({ statusCode: 409 });
    await setArtifactLifecycle(site.id, { ...retire, expectedRevision: 1 }, manager);
    expect((await listAudit(site.id)).filter(row => row.action === "lifecycle.retire")).toHaveLength(1);
    const restored = await setArtifactLifecycle(site.id, { state: "active", expectedRevision: 1 }, manager);
    expect(restored).toMatchObject({ lifecycleState: "active", lifecycleRevision: 2, lifecycleReason: null });
  });

  it("accepts an active same-workspace replacement and rejects an inactive one", async () => {
    const { site } = await createSite({ mode: "paste", html: "Old" });
    const { site: target } = await createSite({ mode: "paste", html: "Replacement" });
    const owner = await upsertUser({ authProvider: "lifecycle", providerSubject: createId("subject") });
    const { site: foreign } = await createSite({ mode: "paste", html: "Another workspace" }, { ownerId: owner.id });
    const manager = context(site.editToken);
    const change = { state: "superseded", replacementSlug: target.slug, expectedRevision: 0 } as const;
    await expect(setArtifactLifecycle(site.id, { ...change, replacementSlug: site.slug }, manager)).rejects.toMatchObject({ statusCode: 400 });
    await expect(setArtifactLifecycle(site.id, { ...change, replacementSlug: foreign.slug }, manager)).rejects.toMatchObject({ statusCode: 404 });
    await rbacQuery("UPDATE sites SET visibility='unlisted' WHERE id=$1", [target.id]);
    await expect(setArtifactLifecycle(site.id, change, manager)).rejects.toMatchObject({ statusCode: 404 });
    await rbacQuery("UPDATE sites SET visibility='public' WHERE id=$1", [target.id]);
    const superseded = await setArtifactLifecycle(site.id, change, manager);
    expect(superseded).toMatchObject({ lifecycleState: "superseded", lifecycleReplacementId: target.id });
    await setArtifactLifecycle(target.id, { state: "retired", expectedRevision: 0 }, context(target.editToken));
    await expect(setArtifactLifecycle(site.id, { ...change, expectedRevision: 1 }, manager)).rejects.toMatchObject({ statusCode: 404 });
  });
});
