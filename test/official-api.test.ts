import { expect, it, vi } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { apiAuditContext, auditRow } from "@/lib/audit";
import { commitAuthorizedVersion } from "@/lib/authorized-commit";
import { rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createShare } from "@/lib/db-shares";
import { listAudit, getSite } from "@/lib/db-sites";
import { createId } from "@/lib/metadata-model";
import { setOfficialVersion } from "@/lib/official-version";
import { readScopedPreviewKey } from "@/lib/preview-key";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { mintSession } from "@/lib/session";
import { canReadVersion, hashToken } from "@/lib/share";
import { createSite, editSite } from "@/lib/sites";
import * as official from "@/lib/application/official";
import { GET as source } from "@/lib/application/site";
import { GET as frame } from "@/lib/application/site-edit-frame";
import { GET as download } from "@/lib/application/export";
import { POST as update } from "@/lib/application/edit";
import { POST as publish } from "@/lib/application/versions";
import { POST as start } from "@/lib/application/uploads";
import { PUT as send } from "@/lib/application/upload-file";
import { POST as finish } from "@/lib/application/upload-commit";
import { putUserSiteRole } from "./site-role";
import { committed, folderFiles, testAudit } from "./helpers";

const origin = "https://official.example";
const route = <T extends object>(fields: T) => ({ params: Promise.resolve(fields) });
function call(cookie: string, method = "GET", body?: object, query = "", headers: Record<string, string> = {}) {
  return new Request(origin + "/api/test" + query, { method, body: JSON.stringify(body),
    headers: { origin, cookie, "content-type": "application/json", ...headers } });
}
async function member() {
  const { id } = await upsertUser({ authProvider: "official", providerSubject: createId("subject") });
  const { cookie } = await mintSession(new Request(origin), id);
  return { id, cookie: cookie.split(";")[0] };
}
async function artifact(files?: Record<string, string>) {
  const owner = await member();
  const input = files ? { mode: "folder" as const, files: folderFiles(files) } : { mode: "paste" as const, html: "<h1>First</h1>" };
  const { site, version } = files ? await createSite(input, { ownerId: owner.id }) : await createSite(input, { ownerId: owner.id }, testAudit());
  const { id, slug } = site, context = route({ slug });
  const read = (cookie = owner.cookie) => official.GET(call(cookie), context);
  const select = (versionId = version.id, cookie = owner.cookie) => official.PUT(call(cookie, "PUT", { versionId, expectedRevision: 0 }), context);
  async function grant(role: "commenter" | "admin") {
    const person = await member();
    await putUserSiteRole(rbacQuery, id, person.id, role, null);
    return person.cookie;
  }
  const edit = async (content: string, path?: string) => committed(await editSite(slug, path === undefined ? { content } : { content, path }, testAudit())).version.id;
  return { owner, site, id, first: version.id, context, edit, read, select, grant };
}

it.each(["missing request", "former owner"])("rejects designation and rolls back publication for %s", async reason => {
  const { owner, first, id } = await artifact();
  const audit = apiAuditContext(call(owner.cookie, "PUT"), { kind: "user", userId: owner.id, anonId: null });
  const version = { id: createId("ver"), siteId: id, source: "upload" as const, official: true, entry: "index.html", byteSize: 1, fileCount: 1 };
  const attempt = (context: ReturnType<typeof testAudit>) =>
    commitAuthorizedVersion(id, version, auditRow(context, id, version.id, "edit"));
  if (reason === "missing request") {
    // @ts-expect-error The designation must carry the authorizing request.
    await expect(setOfficialVersion(id, first, testAudit())).rejects.toThrow("authorizationRequest is required");
    await expect(attempt(testAudit())).rejects.toThrow("authorizationRequest is required");
  } else {
    await rbacQuery("UPDATE sites SET owner_id=$1 WHERE id=$2", [(await member()).id, id]);
    await putUserSiteRole(rbacQuery, id, owner.id, "commenter", null);
    await expect(setOfficialVersion(id, first, audit)).rejects.toThrow();
    await expect(attempt(audit)).rejects.toThrow();
  }
  expect(await getSite(id)).toMatchObject({ officialVersionId: null, currentVersionId: first });
  expect(await rbacQuery("SELECT id FROM versions WHERE id=$1", [version.id])).toEqual([]);
  expect((await listAudit(id)).map(row => row.action)).not.toContain("official.set");
});

it("limits repeated metadata requests by the owner", async () => {
  const { read } = await artifact();
  vi.stubEnv("RESLOPE_RATE_LIMIT", "on");
  vi.stubEnv("RESLOPE_RATE_LIMIT_BURST", "1");
  vi.stubEnv("RESLOPE_RATE_LIMIT_PER_MIN", "1");
  __resetRateLimitForTests();
  try {
    for (const status of [200, 429]) expect((await read()).status).toBe(status);
  } finally {
    vi.unstubAllEnvs();
    __resetRateLimitForTests();
  }
});

it.each(["PUT", "DELETE"] as const)("disallows %s for commenters", async method => {
  const { select, first, grant, context } = await artifact();
  const cookie = await grant("commenter");
  if (method === "DELETE") expect((await select()).status).toBe(200);
  const response = await official[method](call(cookie, method, method === "DELETE" ? {} : { versionId: first }), context);
  expect(response.status).toBe(403);
});
it.each([false, true])("rejects foreign origins even with a token header set to %s", async token => {
  const { owner, first, context } = await artifact();
  const headers: Record<string, string> = { origin: "https://attacker.example" };
  if (token) headers["x-edit-token"] = "unverified-token";
  expect((await official.PUT(call(owner.cookie, "PUT", { versionId: first }, "", headers), context)).status).toBe(401);
});
it("lets a site administrator select and clear the official version", async () => {
  const { grant, first, context } = await artifact(), cookie = await grant("admin");
  expect((await official.PUT(call(cookie, "PUT", { versionId: first }), context)).status).toBe(200);
  expect((await official.DELETE(call(cookie, "DELETE", {}), context)).status).toBe(200);
});

it("keeps the setter identity out of public metadata and the raw ID out of manager replies", async () => {
  const initial = await artifact();
  expect((await initial.select()).status).toBe(200);
  expect(JSON.stringify(await (await initial.read()).json())).not.toContain('"officialSetBy":');
  const { owner, id, first, read, context } = await artifact();
  await rbacQuery("UPDATE users SET display_name='Official manager' WHERE id=$1", [owner.id]);
  expect((await official.PUT(call(owner.cookie, "PUT", { versionId: first }), context)).status).toBe(200);
  await rbacQuery("UPDATE sites SET visibility='public' WHERE id=$1", [id]);
  const managed = await (await read()).json();
  expect(managed.officialSetByName).toBe("Official manager");
  expect(JSON.stringify(managed)).not.toContain('"officialSetBy":');
  const visible = await (await read("")).json();
  expect(visible.officialVersionId).toBe(first);
  expect(visible).not.toHaveProperty("officialSetByName");
});

it("serializes competing choices of the same revision", async () => {
  const { first, edit, id, select } = await artifact();
  const second = await edit("second");
  const responses = await Promise.all([select(first), select(second)]);
  expect(responses.map(row => row.status).sort()).toEqual([200, 409]);
  expect((await getSite(id))?.officialRevision).toBe(1);
});

const replacement = { mode: "paste", html: "<h1>Second</h1>", official: true };
it("refuses to publish an official replacement for a commenter", async () => {
  const { context, grant } = await artifact();
  expect((await publish(call(await grant("commenter"), "POST", replacement), context)).status).toBe(403);
});
it("rejects a repeated conditional upload without moving or auditing the pointer again", async () => {
  const { first, id, owner, context } = await artifact();
  const replace = () => publish(call(owner.cookie, "POST", replacement, "?expected_version=" + first), context);
  const response = await replace();
  expect(response.status).toBe(200);
  const { officialVersionId, versionId } = await response.json();
  expect(officialVersionId).toBe(versionId);
  expect((await replace()).status).toBe(409);
  expect((await getSite(id))?.officialVersionId).toBe(versionId);
  expect((await listAudit(id)).filter(row => row.action === "official.set")).toHaveLength(1);
});

it("restricts a fixed link to its own version even when the official snapshot is public", async () => {
  const { owner, edit, first, id, context } = await artifact();
  const versionId = await edit("second");
  expect((await official.PUT(call(owner.cookie, "PUT", { versionId: first }), context)).status).toBe(200);
  await rbacQuery("UPDATE sites SET visibility='public' WHERE id=$1", [id]);
  const site = (await getSite(id))!, token = createId("token");
  expect(await canReadVersion(call(""), site, first)).toBe(true);
  await createShare({ siteId: id, id: createId("share"), versionId, tokenHash: hashToken(token), policy: "public",
    mode: "view", createdBy: owner.id, createdAnonId: null, label: null, expiresAt: null, passcodeHash: null });
  const request = call("", "GET", undefined, "", { "x-artifact-share": token });
  expect(await canReadVersion(request, site, first)).toBe(false);
  expect(await (await official.GET(request, context)).json()).toMatchObject({ officialVersionId: null, versions: [{ id: versionId }] });
});

it("serves the requested historical source", async () => {
  const { edit, first, context, owner } = await artifact();
  await edit("new source");
  const result = await source(call(owner.cookie, "GET", undefined, "?version=" + first), context);
  expect(result.status).toBe(200);
  expect((await result.json()).content).toContain("First");
});

it("edits a historical tree without mixing in later files and exports both snapshots", async () => {
  const { first, owner, context, edit } = await artifact({ "index.html": "first", "a.txt": "original" });
  const current = await edit("latest", "a.txt");
  const body = { baseVersionId: first, path: "index.html", content: "third" };
  expect((await update(call(owner.cookie, "POST", body, "?expected_version=" + current), context)).status).toBe(200);
  for (const query of ["?version=" + first, ""]) {
    const zip = await download(call(owner.cookie, "GET", undefined, query), context);
    if (query) expect(zip.headers.get("x-artifact-version")).toBe(first);
    const files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
    expect(strFromU8(files["index.html"])).toBe(query ? "first" : "third");
    expect(strFromU8(files["a.txt"])).toBe("original");
  }
});

it("issues editor asset keys for the selected historical snapshot", async () => {
  const { owner, first, site, context, edit } = await artifact({
    "index.html": "<html><head><link rel=stylesheet href=style.css></head><body>First</body></html>", "style.css": "body { color: red }",
  });
  await edit("body { color: blue }", "style.css");
  const preview = await frame(call(owner.cookie, "GET", undefined, "?version=" + first), context);
  expect(preview.status).toBe(200);
  const key = /<base href="[^"~]+~([^/]+)\//.exec(await preview.text())?.[1];
  expect(key).toBeTruthy();
  expect(await readScopedPreviewKey(key!, site)).toMatchObject({ versionId: first });
});

it.each([true, undefined])("commits a chunked upload with official set to %s", async designate => {
  const { cookie } = await member();
  const opened = await start(call(cookie, "POST", { title: "Chunked" }));
  expect(opened.status).toBe(201);
  const { versionId } = await opened.json();
  const file = new Request(origin + "/api/upload", { method: "PUT", headers: { origin, cookie }, body: "<h1>Chunked</h1>" });
  expect((await send(file, route({ versionId, relpath: ["index.html"] }))).status).toBe(200);
  const result = await finish(call(cookie, "POST", designate ? { official: true } : undefined), route({ versionId }));
  expect(result.status).toBe(201);
  expect((await result.json()).officialVersionId).toBe(designate ? versionId : null);
});
