import { afterAll, afterEach, expect, it, vi } from "vitest";
import { zipSync } from "fflate";
import { putTenantAdmin } from "@/lib/role-bindings";
import { closeDbForTests, rbacQuery as sql } from "@/lib/db";
import { upsertUser, insertPublishToken, revokeBrowserSessions } from "@/lib/db-accounts";
import { createShare } from "@/lib/db-shares";
import { getSite, getSiteBySlug } from "@/lib/db-sites";
import { createId } from "@/lib/metadata-model";
import { createSite } from "@/lib/sites";
import { mintSession } from "@/lib/session";
import { resolveViewer } from "@/lib/authz";
import { authorizePreview } from "@/lib/preview-access";
import { hashToken, canReadSite } from "@/lib/share";
import { saveSiteViewerAccess } from "@/lib/sharing/viewer-access";
import { getPublisher } from "@/lib/storage";
import { createPublishTokenSecret, hashTokenSecret } from "@/lib/publish-token";
import { anonymousEditCookie, anonymousEditToken } from "@/lib/anonymous-access";
import { TokenRejectedError } from "@/lib/auth";
import { commitUpload } from "@/lib/mcp/files";
import { DELETE as disown } from "@/lib/application/site-ownership";
import { POST as fork } from "@/lib/application/fork";
import { POST as openUpload } from "@/lib/application/uploads";
import { PUT as putFile } from "@/lib/application/upload-file";
import { POST as commit } from "@/lib/application/upload-commit";
import { assertUploadOrigin } from "@/lib/application/upload-access";
import { GET as readShare } from "@/lib/application/share-reader";
import { GET as editorPage } from "@/lib/application/editor-page";
import { POST as edit } from "@/lib/application/edit";
import { GET as activity } from "@/lib/application/site-admin-activity";
import { POST as publish } from "@/lib/application/site-collection";
import { GET as metadata, PATCH as rename } from "@/lib/application/site";
import * as permissions from "@/lib/application/site-permissions";
import { POST as adopt } from "@/lib/application/identity/adopt";
import { GET as text } from "@/lib/application/site-text";
import { resolveRole } from "./fixtures/authorization-role";
import { revokeShare, updateSiteVisibility } from "./fixtures/stored";
import { putUserSiteRole } from "./site-role";

const origin = "https://audit.test";
const json = { "content-type": "application/json" };
const uploads = "/api/v1/uploads";
const tenants: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await sql("UPDATE tenants SET disabled_at=NULL WHERE id='init'");
  await closeDbForTests();
});
afterAll(async () => {
  for (const id of tenants) {
    await sql("DELETE FROM sites WHERE tenant_id=$1", [id]);
    await sql("DELETE FROM tenant_members WHERE tenant_id=$1", [id]);
    await sql("DELETE FROM tenants WHERE id=$1", [id]);
  }
  await closeDbForTests();
});

const params = <T extends object>(value: T) => ({ params: Promise.resolve(value) });
const path = (slug: string) => "/api/v1/artifacts/" + slug;
const raw = (suffix = "", init?: RequestInit) => new Request(origin + suffix, init);
function browser(suffix: string, cookie = "", method = "GET", body?: object) {
  return raw(suffix, { method, headers: { cookie, origin, ...json }, body: JSON.stringify(body) });
}
async function account() {
  const { id } = await upsertUser({ authProvider: "audit", providerSubject: createId("u"),
    email: createId("e") + "@example.com", emailVerified: true });
  const { session, cookie } = await mintSession(raw(), id);
  return { id, session, cookie: cookie.split(";")[0] };
}
async function artifact(html: string, owner?: Awaited<ReturnType<typeof account>>) {
  const { site } = await createSite({ mode: "paste", html }, owner ? { ownerId: owner.id } : {});
  const url = path(site.slug), context = params({ slug: site.slug });
  const token = { "x-edit-token": site.editToken };
  const current = async () => (await getSite(site.id))!;
  const hide = async () => {
    await updateSiteVisibility(site.id, "private");
    return current();
  };
  return { site, url, context, token, hide, current };
}
async function file(versionId: string, name: string, headers: HeadersInit, body: BodyInit) {
  const endpoint = uploads + "/" + versionId + "/files/" + name;
  return putFile(raw(endpoint, { method: "PUT", headers, body }), params({ versionId, relpath: [name] }));
}

it("keeps the account owner and retired token unchanged after disown returns 410", async () => {
  const owner = await account(), { site, token, url, context, current } = await artifact("<html>private</html>", owner);
  const request = raw("", { headers: token });
  expect(await resolveRole(resolveViewer(request), site)).toBeNull();
  expect((await disown(browser(url + "/ownership", owner.cookie, "DELETE"), context)).status).toBe(410);
  const saved = await current();
  expect(saved.ownerId).toBe(owner.id);
  expect(await resolveRole(resolveViewer(request), saved)).toBeNull();
});
it("invalidates private resource keys on anonymous token rotation", async () => {
  const { hide, token, site, current } = await artifact("<html>private</html>");
  const key = (await authorizePreview(raw("", { headers: token }), await hide(), null))?.key;
  expect(key).toBeTruthy();
  await sql("UPDATE sites SET edit_token='rotated' WHERE id=$1", [site.id]);
  expect(await authorizePreview(raw(), await current(), key!)).toBeNull();
});
it("invalidates private resource keys on session revocation", async () => {
  const owner = await account(), { hide, site } = await artifact("<html>Private</html>", owner);
  const saved = await hide(), key = (await authorizePreview(browser("/s/" + site.slug, owner.cookie), saved, null))?.key;
  expect(key).toBeTruthy();
  await revokeBrowserSessions([owner.session.id]);
  expect(await authorizePreview(browser("/api/preview/" + site.slug), saved, key!)).toBeNull();
});
it("requires login to fork a public artifact under login creation policy", async () => {
  const { site, context, url } = await artifact("<html>one</html>");
  await updateSiteVisibility(site.id, "public");
  vi.stubEnv("RESLOPE_CREATE_POLICY", "login");
  expect((await fork(browser(url + "/fork", "", "POST"), context)).status).toBe(401);
});
it("accepts an explicit anonymous fork token without Origin alongside browser cookies", async () => {
  const { site, context, token, url } = await artifact("<html>Fork source</html>");
  const edit = anonymousEditCookie(raw(), site.slug, site.editToken).split(";")[0];
  const headers = { cookie: edit + "; __Host-reslope_anon=existing-browser", ...token };
  expect((await fork(raw(url + "/fork", { method: "POST", headers }), context)).status).toBe(200);
});

async function collaboration() {
  const owner = await account(), editor = await account(), doc = await artifact("<html>one</html>", owner);
  // The artifact is public, so its viewers could edit it without the grant.
  await saveSiteViewerAccess(sql, doc.site.id, "view", null, 1);
  await putUserSiteRole(sql, doc.site.id, editor.id, "editor", null);
  const revoke = () => sql("DELETE FROM role_bindings WHERE resource_site_id=$1 AND subject_user_id=$2", [doc.site.id, editor.id]);
  return { ...doc, cookie: editor.cookie, revoke };
}
it("blocks additional bytes and commit after an editor loses the grant", async () => {
  const { cookie, site, revoke } = await collaboration();
  const response = await openUpload(browser(uploads, cookie, "POST", { slug: site.slug }));
  expect(response.status).toBe(201);
  const { versionId } = await response.json();
  const put = (body: string) => file(versionId, "index.html", { cookie, origin }, body);
  expect((await put("<html>staged before revocation</html>")).status).toBe(200);
  await revoke();
  expect.soft((await put("<html>two</html>")).status).toBe(403);
  const save = browser(uploads + "/" + versionId + "/commit", cookie, "POST", {});
  expect((await commit(save, params({ versionId }))).status).toBe(403);
});
it("keeps the current version if editing rights end during storage", async () => {
  const { cookie, revoke, context, site, current, url } = await collaboration();
  const storage = getPublisher(), write = storage.writeVersionFiles.bind(storage);
  vi.spyOn(storage, "writeVersionFiles").mockImplementationOnce(async (...args) => {
    await revoke();
    return write(...args);
  });
  const request = browser(url + "/edit", cookie, "POST", { content: "<html>changed after revocation</html>" });
  expect.soft((await edit(request, context)).status).toBe(403);
  expect((await current()).currentVersionId).toBe(site.currentVersionId);
});
it("checks the owner again after reading a new title", async () => {
  const owner = await account(), next = await account(), doc = await artifact("<html>Original</html>", owner);
  const request = browser(doc.url, owner.cookie, "PATCH", { title: "Unauthorized rename" });
  const parse = request.json.bind(request);
  vi.spyOn(request, "json").mockImplementationOnce(async () => {
    await sql("UPDATE sites SET owner_id=$1 WHERE id=$2", [next.id, doc.site.id]);
    return parse();
  });
  expect((await rename(request, doc.context)).status).toBe(403);
  expect((await doc.current()).title).toBe(doc.site.title);
});

it("redacts title and description on a disabled tenant's public share", async () => {
  const owner = await account(), token = createId("t");
  const { site, current } = await artifact('<html><head><title>SECRET TITLE</title><meta name="description" content="SECRET DESCRIPTION"></head></html>', owner);
  await createShare({ id: createId("s"), siteId: site.id, tokenHash: hashToken(token), policy: "public", mode: "view",
    createdBy: owner.id, createdAnonId: null, label: null, versionId: null, expiresAt: null, passcodeHash: null });
  await sql("UPDATE tenants SET disabled_at=1 WHERE id='init'");
  expect(await canReadSite(browser("/"), await current())).toBe(false);
  const response = await readShare(browser("/api/v1/shares/" + token), params({ token }));
  expect(JSON.stringify(await response.json())).not.toContain("SECRET");
});
it("hides the title on a private editor page", async () => {
  const doc = await artifact("<html><title>PRIVATE SECRET TITLE</title></html>", await account());
  await doc.hide();
  const response = await editorPage(browser(doc.url + "/editor"), doc.context);
  expect(JSON.stringify(await response.text())).not.toContain("PRIVATE SECRET");
});
it("allows the owner to inspect takedown activity", async () => {
  const owner = await account(), { site, url, context } = await artifact("<html>one</html>", owner);
  await sql("UPDATE sites SET taken_down_at=1 WHERE id=$1", [site.id]);
  expect((await activity(browser(url + "/admin-activity", owner.cookie), context)).status).toBe(200);
});
it("refuses a cookie-backed form from an opaque origin", async () => {
  const { cookie } = await account(), body = new FormData();
  body.set("mode", "paste");
  body.set("html", "<html>forged creation</html>");
  expect((await publish(raw("/api/v1/artifacts", { method: "POST", headers: { cookie, origin: "null" }, body }))).status).toBe(401);
});
it("distinguishes a rejected upload bearer", async () => {
  const req = raw(uploads + "/x/files/index.html", { headers: { authorization: "Bearer ahp_revoked" } });
  await expect(assertUploadOrigin(req, {})).rejects.toBeInstanceOf(TokenRejectedError);
});
it("explains a rejected upload origin", async () => {
  const req = raw(uploads + "/x", { headers: { cookie: (await account()).cookie, origin: "null" } });
  await expect(assertUploadOrigin(req, {})).rejects.toMatchObject({ statusCode: 401, message: "The request must come from this site" });
});

it("retains the upload tenant through an MCP archive commit", async () => {
  const owner = await account(), tenant = createId("tenant"), secret = createPublishTokenSecret();
  tenants.push(tenant);
  await sql("INSERT INTO tenants(id,name) VALUES($1,$2)", [tenant, "Upload target"]);
  await sql("INSERT INTO tenant_members(tenant_id,user_id) VALUES($1,$2)", [tenant, owner.id]);
  await insertPublishToken({ id: hashTokenSecret(secret), userId: owner.id, name: "audit", createdAt: Date.now() });
  const headers = { origin, authorization: "Bearer " + secret };
  const response = await openUpload(raw(uploads, { method: "POST", headers: { ...headers, ...json, "x-artifact-tenant": tenant }, body: "{}" }));
  expect(response.status).toBe(201);
  const { versionId } = await response.json();
  const bytes = zipSync({ "index.html": new TextEncoder().encode("<html>zip</html>") });
  expect((await file(versionId, "site.zip", headers, Buffer.from(bytes))).status).toBe(200);
  const { slug } = await commitUpload(raw("/mcp", { headers }), versionId);
  expect((await getSiteBySlug(slug))?.tenantId).toBe(tenant);
});

const guestHtml = "<html>Anonymous</html>";
it("returns an edit credential only for an anonymous upload", async () => {
  const owner = await account();
  const submit = (cookie: string, html: string) => publish(browser("/api/v1/artifacts", cookie, "POST", { mode: "paste", html }));
  const response = await submit(owner.cookie, "<html>Owned</html>");
  expect(response.status).toBe(200);
  const saved = await response.json();
  for (const field of ["claimToken", "editToken"]) expect(saved).not.toHaveProperty(field);
  expect((await getSiteBySlug(saved.slug))?.ownerId).toBe(owner.id);
  const guest = await submit("", guestHtml);
  expect(guest.status).toBe(200);
  expect((await guest.json()).editToken).toHaveLength(24);
});

it.each(["cross-origin rename", "account claim"])("does not authorize %s with a browser edit receipt", async action => {
  const { hide, token, context, site, url, current } = await artifact(guestHtml);
  await hide();
  const endpoint = url + "/permissions";
  const response = await permissions.POST(raw(endpoint, { method: "POST", headers: token }), context);
  expect(response.status).toBe(200);
  expect((await response.json()).permissions.canRename).toBe(true);
  const value = response.headers.get("set-cookie")!;
  expect(value).toContain("HttpOnly");
  const cookie = value.split(";")[0];
  const state = await permissions.GET(browser(endpoint, cookie), context);
  expect((await state.json()).permissions.canEditContent).toBe(true);
  if (action === "cross-origin rename") {
    const request = raw(url, { method: "PATCH", headers: { cookie, origin: "null" }, body: JSON.stringify({ title: "forged" }) });
    expect((await rename(request, context)).status).toBe(401);
  } else {
    const person = await account();
    const body = { accountId: person.id, siteIds: [site.id], tenantId: "init" };
    expect((await adopt(browser("/api/v1/me/adopt", cookie + "; " + person.cookie, "POST", body))).status).toBe(403);
  }
  expect((await current()).ownerId).toBeNull();
});
it("bounds receipts and does not send cookies on a permissions read", async () => {
  let cookie = "";
  const token = "a".repeat(64);
  const page = (index: number) => browser("/s/site-" + index, cookie);
  for (let n = 0; n < 150; n++) {
    const header = anonymousEditCookie(page(n), "site-" + n, token);
    expect(header.length).toBeLessThan(3200);
    cookie = header.split(";")[0];
  }
  expect(anonymousEditToken(page(149))).toBe(token);
  expect(anonymousEditToken(page(0))).toBe("");
  expect(cookie.match(/ah_edit=/g)).toHaveLength(1);
  const doc = await artifact(guestHtml);
  const response = await permissions.GET(raw(doc.url + "/permissions", { headers: doc.token }), doc.context);
  expect(response.status).toBe(200);
  expect(response.headers.get("set-cookie")).toBeNull();
});

async function pinned() {
  const owner = await account(), doc = await artifact("<html><body>Original snapshot</body></html>", owner);
  const { site, url, context } = doc;
  await doc.hide();
  const token = createId("share"), id = createId("shr");
  await createShare({ id, tokenHash: hashToken(token), siteId: site.id, mode: "view", versionId: site.currentVersionId,
    createdBy: owner.id, policy: "public", createdAnonId: null, label: null, passcodeHash: null, expiresAt: null });
  const change = browser(url + "/edit", owner.cookie, "POST", { content: "<html><body>New snapshot</body></html>" });
  expect((await edit(change, context)).status).toBe(200);
  const link = (suffix: string) => url + suffix + "?share=" + token;
  const copy = (data?: object) => fork(browser(link("/fork"), "", "POST", data), context);
  return { ...doc, id, link, copy };
}
it.each(["text", "metadata"])("restricts %s to a pinned snapshot and forbids raw file access", async kind => {
  const { site, context, link } = await pinned();
  const endpoint = link(kind === "text" ? "/text" : "");
  const handler = kind === "text" ? text : metadata;
  const response = await handler(browser(endpoint), context);
  expect(response.status).toBe(200);
  const result = await response.json();
  if (kind === "text") {
    expect(result.versionId).toBe(site.currentVersionId);
    expect(result.text).toContain("Original snapshot");
  } else {
    expect(result.version.id).toBe(site.currentVersionId);
    expect(result).not.toHaveProperty("content");
  }
  expect((await handler(browser(endpoint + "&file=index.html"), context)).status).toBe(403);
});
it("refuses a fork of a newer revision through a pinned link", async () => {
  const { current, copy } = await pinned();
  expect((await copy({ source_version_id: (await current()).currentVersionId })).status).toBe(404);
});
it("copies the authorized text and denies a repeat after revocation", async () => {
  const { id, copy } = await pinned();
  const response = await copy();
  expect(response.status).toBe(200);
  const { slug } = await response.json(), cookie = response.headers.get("set-cookie")!.split(";")[0];
  const saved = await text(browser(path(slug) + "/text", cookie), params({ slug }));
  expect((await saved.json()).text).toContain("Original snapshot");
  await revokeShare(id);
  expect((await copy()).status).toBe(404);
});

it.each([
  ["rename", "Managed", "Requested correction", "site.management"],
  ["upload", "Managed upload", "Upload correction", "site.management"],
  ["text", "Managed text", "Read correction", "site.read"],
] as const)("records just one audit entry for managed %s", async (operation, title, reason, action) => {
  const owner = await account(), manager = await account();
  const { site, context, url } = await artifact("<html>" + title + "</html>", owner);
  await putTenantAdmin(sql, "init", manager.id, true, null);
  const access = { cookie: manager.cookie, "x-management-reason": reason };
  const headers = { ...access, ...json, origin };
  if (operation === "text") {
    expect((await text(raw(url + "/text", { headers: access }), context)).status).toBe(200);
  } else if (operation === "rename") {
    const request = raw(url, { method: "PATCH", headers, body: JSON.stringify({ title: "Renamed" }) });
    expect((await rename(request, context)).status).toBe(200);
  } else {
    const opened = await openUpload(raw(uploads, { method: "POST", headers, body: JSON.stringify({ slug: site.slug }) }));
    expect(opened.status).toBe(201);
    const { versionId } = await opened.json();
    for (const name of ["index.html", "two.html"]) expect((await file(versionId, name, headers, "<html>chunk</html>")).status).toBe(200);
  }
  expect(await sql("SELECT id FROM rbac_audit WHERE action=$1 AND target_id=$2", [action, site.id])).toHaveLength(1);
});
