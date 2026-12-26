import { afterAll, afterEach, expect, it, vi } from "vitest";
import { closeDbForTests, rbacQuery as sql, rbacTransaction } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createShare, getShare } from "@/lib/db-shares";
import { getSite } from "@/lib/db-sites";
import { createSite } from "@/lib/sites";
import { createId } from "@/lib/metadata-model";
import { mintSession, resolveSession } from "@/lib/session";
import { authorizePreview } from "@/lib/preview-access";
import { canReadVersion, hashToken } from "@/lib/share";
import { describePermissions, requirePermission } from "@/lib/authz";
import * as audit from "@/lib/audit";
import { errorResponse } from "@/lib/api-http";
import { createComment } from "@/lib/comments/service";
import { getAgentContext } from "@/lib/comments/agent-context";
import { PATCH } from "@/lib/application/share-item";
import { DELETE } from "@/lib/application/share-grants";
import { inviteGuest, uninviteGuest, listGrants, updateSiteVisibility } from "./fixtures/stored";

const origin = "https://audit.test";
const anonymous = () => new Request(origin);
afterAll(closeDbForTests);
afterEach(() => { vi.restoreAllMocks(); });

async function account() {
  const { id } = await upsertUser({ authProvider: "audit", providerSubject: createId("u"),
    email: createId("e") + "@test.com", emailVerified: true });
  const { cookie } = await mintSession(anonymous(), id);
  return { id, cookie: cookie.split(";")[0] };
}

async function document() {
  const owner = await account();
  const { site: created } = await createSite({ mode: "paste", html: "<html><head></head><body>old secret</body></html>" },
    { ownerId: owner.id });
  await updateSiteVisibility(created.id, "private");
  const read = async () => (await getSite(created.id))!;
  const site = await read();
  async function advance() {
    const id = createId("ver");
    await sql("INSERT INTO versions(id,site_id,entry,file_count,byte_size,source,created_at) VALUES($1,$2,'index.html',1,1,'upload',$3)",
      [id, site.id, Date.now()]);
    await sql("UPDATE sites SET current_version_id=$1 WHERE id=$2", [id, site.id]);
    return read();
  }
  return { site, owner, read, advance };
}

async function shared(policy: "people" | "public" = "people", mode: "view" | "comment" | "edit" = "view") {
  const doc = await document(), { site, owner } = doc;
  const id = createId("shr"), token = createId("link");
  await createShare({ id, siteId: site.id, tokenHash: hashToken(token), policy, mode, createdBy: owner.id,
    versionId: mode === "comment" ? site.currentVersionId : null, expiresAt: null, label: null, passcodeHash: null, createdAnonId: null });
  const context = { params: Promise.resolve({ shareId: id, slug: site.slug }) };
  const url = origin + "/api/v1/artifacts/" + site.slug + "/shares/" + id;
  const credentials = { origin, cookie: owner.cookie };
  const request = (body: object) => new Request(url, { method: "PATCH", body: JSON.stringify(body),
    headers: { ...credentials, "content-type": "application/json" } });
  const patch = (body: object) => PATCH(request(body), context);
  const add = (email: string) => inviteGuest(id, { email }, owner.id);
  const emails = async () => (await listGrants(id)).map(row => row.email);
  const stored = async () => (await getShare(id))!;
  return { ...doc, id, token, url, credentials, request, patch, context, add, emails, stored };
}

it("expires a following preview when its version leaves the reader set", async () => {
  const { site, advance, token } = await shared("public");
  const request = new Request(origin, { headers: { "x-artifact-share": token } });
  const key = (await authorizePreview(request, site, null))?.key;
  expect(key).toBeTruthy();
  const current = await advance();
  expect(await canReadVersion(request, current, site.currentVersionId)).toBe(false);
  expect(await authorizePreview(anonymous(), current, key!)).toBeNull();
});
it("serves official subresources after the next edit", async () => {
  const { site, read, advance } = await document();
  await updateSiteVisibility(site.id, "public");
  await advance();
  await sql("UPDATE sites SET official_version_id=$1 WHERE id=$2", [site.currentVersionId, site.id]);
  const current = await read(), request = new Request(origin + "/?v=" + site.currentVersionId);
  const key = (await authorizePreview(request, current, null))?.key;
  expect(key).toBeTruthy();
  expect(await authorizePreview(anonymous(), current, key!)).not.toBeNull();
});
it("keeps a later version out of a pinned discussion's agent context", async () => {
  const { site, id, token, advance } = await shared("public", "comment");
  const { cookie } = await account();
  const request = new Request(origin, { headers: { origin, cookie, "x-artifact-share": token } });
  const comment = await createComment(request, site.slug, {
    body: "review", clientRequestId: crypto.randomUUID(), anchor: { kind: "document", filePath: "index.html", schemaVersion: 1 },
    scope: { siteId: site.id, versionId: site.currentVersionId, entry: { kind: "share", shareId: id } },
  });
  const current = await advance(), bundle = await getAgentContext(request, site.slug, comment.detail.thread.id);
  expect(await canReadVersion(request, current, current.currentVersionId)).toBe(false);
  expect(JSON.stringify(bundle)).not.toContain(current.currentVersionId);
});

it.each(["tenant", "official version", "fixed link"])("rejects a foreign reference for %s", async kind => {
  const { site } = await document(), other = (await document()).site;
  if (kind === "tenant") await expect(sql("UPDATE sites SET tenant_id=$1 WHERE id=$2", ["missing-tenant", site.id])).rejects.toThrow();
  else if (kind === "official version") {
    await expect(sql("UPDATE sites SET official_version_id=$1 WHERE id=$2", [other.currentVersionId, site.id])).rejects.toThrow();
  } else await expect(createShare({
    id: createId("shr"), tokenHash: hashToken(createId("link")), siteId: site.id, versionId: other.currentVersionId,
    mode: "view", policy: "public", passcodeHash: null, label: null, expiresAt: null, createdAnonId: null, createdBy: null,
  })).rejects.toThrow();
});
it("ignores the old edit token when another account is signed in", async () => {
  const { site, read } = await document(), { cookie } = (await document()).owner;
  await sql("UPDATE sites SET edit_token='retired-token' WHERE id=$1", [site.id]);
  const req = new Request(origin, { headers: { cookie, "x-edit-token": "retired-token" } });
  expect(await describePermissions(req, await read())).toMatchObject({ canEditContent: false, canManageSharing: false });
});
it("advertises source reads only to a read-scoped owner", async () => {
  const { site, owner } = await document();
  const req = new Request(origin, { headers: { cookie: owner.cookie } });
  const session = (await resolveSession(req))!;
  expect(await describePermissions(req, site, { ...session, scopes: ["artifacts:read"] })).toMatchObject({
    canDelete: false, canManageSharing: false, canEditContent: false, canReadSource: true,
  });
});
it("explains an anonymous edit refusal", async () => {
  const { site } = await document();
  await expect(requirePermission(anonymous(), site, "site.content.edit")).rejects.toThrow("Please sign in first");
});
it("names the missing OAuth scope in the response", async () => {
  const { owner, site } = await document();
  const session = (await resolveSession(new Request(origin, { headers: { cookie: owner.cookie } })))!;
  const request = new Request(origin, { method: "POST" });
  const response = await requirePermission(request, site, "site.content.edit", { ...session, scopes: ["artifacts:read"] })
    .then(() => { throw new Error("Unexpected edit permit"); }, errorResponse);
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ code: "insufficient_scope", scope: "artifacts:write" });
});

it("renames a link without undoing a simultaneous restriction", async () => {
  const { id, request, stored, context } = await shared("public", "edit");
  const input = { label: "new label" }, req = request(input);
  req.text = async () => {
    await sql("UPDATE site_shares SET policy='login',mode='view' WHERE id=$1", [id]);
    return JSON.stringify(input);
  };
  expect((await PATCH(req, context)).status).toBe(200);
  expect(await stored()).toMatchObject({ policy: "login", mode: "view" });
});
it("leaves a newer restriction in force after an old confirmation", async () => {
  const { patch, stored } = await shared("public", "edit");
  expect((await patch({ policy: "login", mode: "view", expectedRevision: 0 })).status).toBe(200);
  expect((await patch({ policy: "public", mode: "edit", expectedRevision: 0, label: "stale" })).status).toBe(409);
  expect((await stored()).policy).toBe("login");
});
it("rejects an explicit null revision and leaves both policy and revision unchanged", async () => {
  const { patch, stored } = await shared();
  expect((await patch({ policy: "public", expectedRevision: null })).status).toBe(400);
  expect(await stored()).toMatchObject({ policy: "people", revision: 0 });
});
it.each(["stale", "revoked during parsing", "already revoked"])("reports the right conflict when %s", async mode => {
  const { patch, request, context, id } = await shared("public");
  const input = { label: "edit", expectedRevision: 0 };
  expect((await (await patch(input)).json()).share.revision).toBe(1);
  const revoke = () => sql("UPDATE site_shares SET revoked_at=1 WHERE id=$1", [id]);
  if (mode === "already revoked") await revoke();
  const req = request(input);
  if (mode === "revoked during parsing") req.text = async () => {
    await revoke();
    return JSON.stringify({ label: "race" });
  };
  const response = await PATCH(req, context);
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject(mode === "stale" ? { code: "share_revision_conflict", revision: 1 } : { code: "share_revoked" });
});

it("rolls back a guest and its revision when the surrounding transaction aborts", async () => {
  const { id, owner, stored } = await shared();
  await expect(rbacTransaction(async q => {
    await inviteGuest(id, { email: "rollback@example.com" }, owner.id, work => work(q));
    throw new Error("abort grant");
  })).rejects.toThrow("abort grant");
  expect(await listGrants(id)).toHaveLength(0);
  expect((await stored()).revision).toBe(0);
});
it.each(["add", "remove"])("reverts a standalone %s if the revision cannot be written", async operation => {
  const { id, add, stored, emails } = await shared(), keep = "keep@example.com";
  await add(keep);
  const { revision } = await stored();
  const pg = process.env.RESLOPE_DB_DRIVER === "postgres";
  await sql(pg
    ? "ALTER TABLE site_shares ADD CONSTRAINT test_revision_failure CHECK (id <> '" + id + "' OR revision=" + revision + ")"
    : "CREATE TRIGGER test_revision_failure BEFORE UPDATE OF revision ON site_shares WHEN NEW.id='" + id + "' BEGIN SELECT RAISE(ABORT, 'revision failure'); END");
  try {
    const result = operation === "add" ? add("reject@example.com") : uninviteGuest(id, { email: keep });
    await expect(result).rejects.toThrow();
    expect(await emails()).toEqual([keep]);
    expect((await stored()).revision).toBe(revision);
  } finally {
    await sql(pg ? "ALTER TABLE site_shares DROP CONSTRAINT test_revision_failure" : "DROP TRIGGER test_revision_failure");
  }
});
it("changes both counters only for real additions and removals", async () => {
  const { id, owner } = await shared();
  const counters = async () => (await sql("SELECT revision,access_revision FROM site_shares WHERE id=$1", [id]))[0];
  for (const target of [{ email: "same@example.com" }, { userId: owner.id }]) {
    const add = () => inviteGuest(id, target, owner.id), drop = () => uninviteGuest(id, target);
    await add();
    const before = await counters();
    await add();
    expect(await counters()).toEqual(before);
    await drop();
    const removed = await counters();
    expect(removed).toEqual({ revision: Number(before.revision) + 1, access_revision: Number(before.access_revision) + 1 });
    await drop();
    expect(await counters()).toEqual(removed);
  }
});

it.each(["PATCH", "DELETE"])("returns the committed grants from %s even after a second edit", async method => {
  const { patch, url, credentials, context, stored, add, emails } = await shared();
  const later = "later@example.com", removed = "removed@example.com", snapshot = "snapshot@example.com";
  if (method === "DELETE") await add(removed);
  vi.spyOn(audit, "recordSiteAudit").mockImplementationOnce(async () => { await add(later); });
  if (method === "PATCH") {
    const response = await patch({ label: "snapshot", expectedRevision: 0, grants: [{ email: snapshot }] });
    expect(response.status).toBe(200);
    const { share } = await response.json();
    expect(share.revision).toBe(1);
    expect(share.grants.map((row: { email: string }) => row.email)).toEqual([snapshot]);
    expect((await stored()).revision).toBe(2);
  } else {
    const response = await DELETE(new Request(url + "/grants?email=" + removed, { method, headers: credentials }), context);
    expect(response.status).toBe(200);
    expect((await response.json()).grants).toEqual([]);
    expect(await emails()).toEqual([later]);
  }
});
