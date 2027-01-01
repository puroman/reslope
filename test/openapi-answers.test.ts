import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { ACCOUNT_HEADER } from "@reslope/contracts/features";
import { gzipSync, zipSync } from "fflate";
import sharp from "sharp";
import { expect, it, vi } from "vitest";
import { rbacQuery } from "@/lib/db";
import { runNextPackageJob } from "@/lib/package-jobs";
import { routes } from "../apps/api/src/http/listener";
// @ts-expect-error The generator is a plain script without types.
import document from "../scripts/migration/openapi.mjs";
import { home, member, separateAccounts, signInEnabled } from "./fixtures/agent-account";
import { call, covered } from "./fixtures/openapi-call";
import { schemaProblems } from "./fixtures/openapi-schema";

separateAccounts();

type Operation = { operationId: string; responses?: Record<string, { content?: object }> };

const page = "<title>Survey</title><h1>Harbour depths</h1>";
const paste = { mode: "paste", title: "Survey", html: page };
const capabilities = { db: { rules: [{ path: "", read: "view", write: "interact" }] }, unheardOf: {} };
const files = "uploads/{versionId}/files/{relpath}";

it("answers of artifact operations match their description", async () => {
  const [as, colleague] = [await member(), await member()];
  const key = { "idempotency-key": "survey-first-publish" };
  const { slug, versionId } = await call("POST", "artifacts", [], { as, body: { ...paste, capabilities }, headers: key });
  await call("POST", "artifacts", [], { body: paste });
  await call("GET", "operations/{key}", [key["idempotency-key"]], { as });
  await call("PATCH", "artifacts/{slug}", [slug], { as, body: { title: "Soundings" } });

  const next = await call("POST", "artifacts/{slug}/versions", [slug], { as, body: paste, query: "?expected_version=" + versionId });
  await call("GET", "artifacts/{slug}/versions", [slug], { as, query: "?activity=1" });
  await call("POST", "artifacts/{slug}/rollback", [slug], { as, body: { versionId } });
  await call("PUT", "artifacts/{slug}/official", [slug], { as, body: { versionId: next.versionId } });
  await call("DELETE", "artifacts/{slug}/official", [slug], { as });

  await call("PUT", "artifacts/{slug}/tags", [slug], { as, body: { tags: ["harbour"] } });
  await call("GET", "artifacts/{slug}/tags", [slug], { as });
  await call("GET", "tags", [], { as });
  await call("PUT", "artifacts/{slug}/description", [slug], { as, body: { description: "Depths measured in March" } });
  await call("GET", "artifacts/{slug}/description", [slug], { as });

  await call("GET", "artifacts/{slug}/preview", [slug], { as });
  const card = { headline: "Depths", summary: "March", facts: ["4 m"], accent: "#336699", kind: "Report" };
  const saved = await call("PUT", "artifacts/{slug}/preview", [slug], { as, body: { card } });
  await call("GET", "artifacts/{slug}/preview", [slug], { as });
  await call("DELETE", "artifacts/{slug}/preview", [slug], { as, query: "?expected_preview_revision=" + saved.revision });
  const latest = (await call("GET", "artifacts/{slug}/versions", [slug], { as })).currentVersionId;
  await call("GET", "artifacts/{slug}/preview", [slug], { as, query: "?publication_version=" + latest });

  await call("GET", "artifacts/{slug}/fork", [slug], { as });
  await call("PATCH", "artifacts/{slug}/fork", [slug], { as, body: { allowCopy: true } });
  await call("POST", "artifacts/{slug}/fork", [slug], { as, body: {} });
  await call("GET", "artifacts/{slug}/download", [slug], { as });

  await call("POST", "artifacts/{slug}/ownership", [slug], { as, body: { email: colleague.email } });
  await call("DELETE", "artifacts/{slug}", [slug], { as: colleague });
});

it("answers of upload operations match their description", async () => {
  const as = await member(), bytes = new TextEncoder().encode(page);
  const { versionId } = await call("POST", "uploads", [], { as, body: { title: "Survey" }, status: 201 });
  await call("PUT", files, [versionId, "index.html"], { as, body: bytes });
  await call("GET", "uploads", [], { as });
  await call("GET", "uploads/{versionId}", [versionId], { as });
  await call("POST", "uploads/{versionId}/commit", [versionId], { as, body: { visibility: "team" }, status: 201 });
  const open = await call("POST", "uploads", [], { as, body: {}, status: 201 });
  await call("DELETE", "uploads/{versionId}", [open.versionId], { as });

  const archive = zipSync({ "index.html": bytes });
  const bundle = { package: { source: "archive", name: "site.zip" } };
  const chunked = (await call("POST", "uploads", [], { as, body: bundle, status: 201 })).versionId;
  await call("PUT", "uploads/{versionId}/chunks", [chunked], { as, body: archive, query: "?index=0&final=1" });
  await call("GET", "uploads/{versionId}", [chunked], { as });

  const key = { "idempotency-key": "survey-package-publish" };
  const commit = { as, body: {}, headers: key, query: "?async=1", status: 202 };
  await call("POST", "uploads/{versionId}/commit", [chunked], commit);
  await call("GET", "operations/{key}", [key["idempotency-key"]], { as });
  await call("GET", "uploads/jobs", [], { as });
  await rbacQuery("UPDATE package_jobs SET state='failed',retryable=1 WHERE version_id=$1", [chunked]);
  expect((await call("POST", "uploads/{versionId}/commit", [chunked], { as, status: 202 })).status).toBe("failed");
  await rbacQuery("UPDATE package_jobs SET retryable=0 WHERE version_id=$1", [chunked]);
  await call("POST", "uploads/{versionId}/retry", [chunked], { as, status: 400 });
  await rbacQuery("UPDATE package_jobs SET retryable=1 WHERE version_id=$1", [chunked]);
  await call("POST", "uploads/{versionId}/retry", [chunked], { as, status: 202 });
  expect(await runNextPackageJob()).toBe(true);
  expect((await call("GET", "uploads/{versionId}", [chunked], { as })).status).toBe("completed");
  await call("POST", "uploads/{versionId}/commit", [chunked], { as });
  await call("GET", "operations/{key}", [key["idempotency-key"]], { as });

  const shell = (await call("POST", "uploads", [], { as, body: bundle, status: 201 })).versionId;
  const ticket = await call("POST", "uploads/{versionId}/handoff", [shell], { as, status: 201 });
  await call("PUT", "uploads/{versionId}/handoff", [shell], { body: archive, headers: ticket.headers });
});

it("accepts a form, and sends a gzip original back as one", async () => {
  const as = await member(), form = new FormData();
  form.set("mode", "file");
  form.set("title", "Survey");
  form.set("file", new File([page], "index.html", { type: "text/html" }));
  const { slug, versionId } = await call("POST", "artifacts", [], { as, body: form });
  await call("POST", "artifacts/{slug}/versions", [slug], { as, body: form, query: "?expected_version=" + versionId });
  for (const path of ["artifacts", "artifacts/{slug}/versions"]) {
    const { content } = document.paths["/api/v1/" + path].post.requestBody;
    expect(Object.keys(content)).toEqual(["application/json", "multipart/form-data"]);
    for (const name of form.keys()) expect(document.components.schemas.PublishForm.properties).toHaveProperty(name);
  }

  // A tar with one file, which is all a gzip original needs.
  const file = new TextEncoder().encode(page), tar = new Uint8Array(2048 + Math.ceil(file.length / 512) * 512);
  const put = (at: number, text: string) => tar.set(new TextEncoder().encode(text), at);
  put(0, "index.html"); put(100, "0000644"); put(124, file.length.toString(8).padStart(11, "0")); put(148, "        "); put(156, "0"); put(257, "ustar");
  put(148, tar.subarray(0, 512).reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0") + "\0 ");
  tar.set(file, 512);
  const bundle = { package: { source: "archive", name: "site.tar.gz" } };
  const { versionId: upload } = await call("POST", "uploads", [], { as, body: bundle, status: 201 });
  await call("PUT", files, [upload, "original"], { as, body: gzipSync(tar) });
  const packaged = await call("POST", "uploads/{versionId}/commit", [upload], { as, body: {}, status: 201 });
  await call("GET", "artifacts/{slug}/download", [packaged.slug], { as });
});

it("an upload without an account belongs to the cookie it was given", async () => {
  const sent: { cookie?: string } = {};
  const { versionId } = await call("POST", "uploads", [], { body: {}, status: 201, sent });
  const bytes = new TextEncoder().encode(page), mine = { cookie: sent.cookie! };
  await call("PUT", files, [versionId, "index.html"], { body: bytes, status: 404 });
  await call("GET", "uploads/{versionId}", [versionId], { status: 404 });
  await call("POST", "uploads/{versionId}/commit", [versionId], { body: {}, status: 404 });
  await call("PUT", files, [versionId, "index.html"], { body: bytes, headers: mine });
  await call("GET", "uploads/{versionId}", [versionId], { headers: mine });
  await call("POST", "uploads/{versionId}/commit", [versionId], { body: {}, headers: mine, status: 201 });
  const publisher: { cookie?: string } = {};
  await call("POST", "artifacts", [], { body: paste, sent: publisher });
  expect(publisher.cookie).toContain("reslope_anon=");
});

it("answers for private app invitations match their description", async () => {
  signInEnabled();
  const [as, friend] = [await member(), await member()];
  const { slug } = await call("POST", "artifacts", [], { as, body: paste });
  const access = "artifacts/{slug}/app-access", sharing = "artifacts/{slug}/sharing";
  await call("PUT", sharing, [slug], { as, body: { visibility: "private" } });
  const { token, id } = await call("POST", access, [slug], { as, body: { email: friend.email }, status: 201 });
  await call("GET", "shares/{token}", [token], { as: friend });
  await call("GET", sharing, [slug], { as, query: "?panel=1" });
  await call("POST", "shares/{token}/join", [token], { as: friend, body: { accountId: friend.id } });
  await call("DELETE", access, [slug], { as, body: { inviteId: id } });
});

it("answers of sharing operations match their description", async () => {
  const [as, colleague] = [await member(), await member()];
  const { slug, versionId } = await call("POST", "artifacts", [], { as, body: paste });
  const main = "artifacts/{slug}/sharing", links = "artifacts/{slug}/shares", link = links + "/{shareId}";

  await call("PUT", main, [slug], { as, body: { viewerAccess: "view" } });
  await call("PUT", main, [slug], { as, body: { visibility: "private" } });
  await call("PUT", main, [slug], { as, body: { visibility: "private", expectedRevision: 99 }, status: 409 });
  await call("PUT", main, [slug], { as, body: {}, status: 400 });
  await call("GET", main, [slug], { as: colleague, status: 404 });
  await call("PUT", main, [slug], { as, body: { visibility: "public" } });
  await call("GET", main, [slug], { as: colleague, status: 403 });
  await call("GET", main, [slug], { status: 403 });
  await call("GET", main, [slug], { as, headers: { [ACCOUNT_HEADER]: colleague.id }, status: 401 });
  await call("GET", main, [slug], { as });
  await call("GET", main, [slug], { as, query: "?summary=1" });
  await rbacQuery(
    "INSERT INTO role_bindings(id,subject_type,subject_user_id,resource_type,resource_site_id,role_id,created_at,updated_at) SELECT 'rb_reader','user',$1,'site',id,'viewer',1,1 FROM sites WHERE slug=$2",
    [colleague.id, slug]);
  expect((await call("GET", main, [slug], { as, query: "?summary=1" })).members).not.toEqual([]);
  expect((await call("GET", main, [slug], { as, query: "?panel=1" })).bindings).not.toEqual([]);
  expect((await call("GET", main, [slug], { as, query: "?panel=1&q=" + colleague.email })).members).not.toEqual([]);
  await call("GET", main, [slug], { as, query: "?panel=1&cursor=next", status: 400 });

  // Without a body: a link with no end date and no passcode.
  const open = await call("POST", links, [slug], { as, status: 201 });
  expect([open.share.expiresAt, open.passcode]).toEqual([null, undefined]);
  const terms = { policy: "passcode", expiresInDays: 7, versionId, label: "March", source: "publish" };
  const coded = await call("POST", links, [slug], { as, body: terms, status: 201 });
  expect(coded.passcode).toBeDefined();
  await call("POST", links, [slug], { as, body: { policy: "nobody" }, status: 400 });
  expect((await call("PATCH", link, [slug, open.share.id], { as, body: { policy: "passcode" } })).passcode).toBeDefined();
  const guests = [{ email: "reader@example.org" }, { userId: colleague.id }];
  await call("PATCH", link, [slug, coded.share.id], { as, body: { policy: "people", grants: guests } });
  await call("PATCH", link, [slug, coded.share.id], { as, body: { expectedRevision: 99 }, status: 409 });
  await call("PATCH", link, [slug, "shr_absent"], { as, body: {}, status: 404 });
  await call("DELETE", link, [slug, open.share.id], { as });
  await call("DELETE", link, [slug, open.share.id], { as });
  await call("PATCH", link, [slug, open.share.id], { as, body: {}, status: 409 });
  await rbacQuery("UPDATE site_shares SET expires_at=1 WHERE id=$1", [coded.share.id]);
  const { shares } = await call("GET", links, [slug], { as });
  expect(shares.map((share: { status: string }) => share.status).sort()).toEqual(["expired", "revoked"]);
});

it("the creator of an artifact without an account manages its sharing", async () => {
  const sent: { cookie?: string } = {};
  const { slug, editToken } = await call("POST", "artifacts", [], { body: paste, sent });
  for (const headers of [{ cookie: sent.cookie! }, { "x-edit-token": editToken }] as Record<string, string>[]) {
    await call("PUT", "artifacts/{slug}/sharing", [slug], { headers, body: { visibility: "unlisted" } });
    await call("GET", "artifacts/{slug}/sharing", [slug], { headers });
    const { share } = await call("POST", "artifacts/{slug}/shares", [slug], { headers, body: { policy: "public" }, status: 201 });
    await call("GET", "artifacts/{slug}/shares", [slug], { headers });
    await call("PATCH", "artifacts/{slug}/shares/{shareId}", [slug, share.id], { headers, body: { label: "Field" } });
    await call("DELETE", "artifacts/{slug}/shares/{shareId}", [slug, share.id], { headers });
  }
});

it("answers of comment operations match their description", async () => {
  const [as, stranger] = [await member(), await member()];
  const { slug, versionId } = await call("POST", "artifacts", [], { as, body: paste });
  await call("PUT", "artifacts/{slug}/sharing", [slug], { as, body: { visibility: "private" } });
  const { siteId } = await call("GET", "artifacts/{slug}/sharing", [slug], { as });
  const scope = { siteId, versionId, entry: { kind: "main" } };
  const anchor = { kind: "document", schemaVersion: 1, filePath: "index.html" };
  const send = async (path: string, body: BodyInit, type?: string) => {
    const reply = await routes("", new AbortController().signal).request(`${home}/api/v1/artifacts/${slug}/comments${path}`, {
      method: "POST", headers: { ...as.headers, ...(type && { "content-type": type }) }, body,
    });
    expect(reply.status).toBe(201);
    return reply.json();
  };
  const start = (more: object) => send("", JSON.stringify({ scope, clientRequestId: randomUUID(), anchor, body: "Check the depth", ...more }), "application/json");

  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: "#336699" } }).png().toBuffer();
  const form = new FormData();
  form.set("file", new File([new Uint8Array(png)], "chart.png", { type: "image/png" }));
  form.set("scope", JSON.stringify(scope));
  const image = await send("/attachments", form);
  const plain = (await start({})).thread.id, pictured = (await start({ attachmentIds: [image.id] })).thread.id;

  const one = "artifacts/{slug}/comments/{threadId}", messages = one + "/messages", result = one + "/result";
  const context = one + "/agent-context", list = "artifacts/{slug}/comments/agent-list";
  expect((await call("GET", one, [slug, plain], { as })).messages.items[0].attachments).toEqual([]);
  expect((await call("GET", one, [slug, pictured], { as })).messages.items[0].attachments).toHaveLength(1);
  await call("GET", one, [slug, plain], { as: stranger, status: 404 });
  await call("GET", one, [slug, plain], { as, query: "?page=2", status: 400 });

  const reply = { clientRequestId: randomUUID(), body: "Measured twice", bodyFormat: "lightweight" };
  await call("POST", messages, [slug, plain], { as, body: reply });
  await call("POST", messages, [slug, plain], { as, body: reply });
  await call("POST", messages, [slug, plain], { as, body: { ...reply, body: "Once" }, status: 409 });
  await call("POST", messages, [slug, plain], { body: reply, status: 401 });
  await call("POST", messages, [slug, plain], { as, body: { ...reply, body: "x".repeat(70_000) }, status: 413 });
  const first = await call("GET", messages, [slug, plain], { as, query: "?limit=1" });
  await call("GET", messages, [slug, plain], { as, query: "?cursor=" + first.nextCursor });
  await call("GET", messages, [slug, pictured], { as });

  await call("GET", result, [slug, plain], { as });
  await call("GET", result, [slug, plain], { status: 404 });
  const linked = await call("PATCH", result, [slug, plain], { as, body: { expectedRevision: 1, versionId } });
  expect(linked.resultVersionNumber).toBe(1);
  await call("PATCH", result, [slug, plain], { as, body: { expectedRevision: 1, versionId: null }, status: 409 });
  await call("PATCH", result, [slug, plain], { as, body: { expectedRevision: 2, versionId: "ver_absent" }, status: 404 });
  expect((await call("GET", one, [slug, plain], { as })).thread.resultVersionId).toBe(versionId);
  await call("GET", context, [slug, plain], { as });
  await call("PATCH", result, [slug, plain], { as, body: { expectedRevision: 2, versionId: null } });
  await call("GET", context, [slug, pictured], { as });
  await call("GET", list, [slug], { as, query: "?limit=1" });
  await call("GET", list, [slug], { as, query: "?aggregate=true&allVersions=true" });
  await call("GET", list, [slug], { as, query: "?shareId=shr_absent", status: 400 });

  // A thread on a share link, read through its token, and one whose first message is gone.
  const { share, token } = await call("POST", "artifacts/{slug}/shares", [slug], { as, body: { mode: "comment" }, status: 201 });
  const shared = (await start({ scope: { ...scope, entry: { kind: "share", shareId: share.id } } })).thread.id;
  await call("GET", one, [slug, shared], { as });
  await call("GET", list, [slug], { as, headers: { "x-artifact-share": token } });
  await call("GET", list, [slug], { as, query: "?aggregate=true" });
  const [root] = (await call("GET", messages, [slug, pictured], { as })).items;
  await routes("", new AbortController().signal).request(`${home}/api/v1/artifacts/${slug}/comments/${pictured}/messages/${root.id}`, {
    method: "DELETE", headers: { ...as.headers, "content-type": "application/json" }, body: JSON.stringify({ expectedRevision: 1 }),
  });
  expect((await call("GET", context, [slug, pictured], { as })).threads[0].messages.items[0].content.state).toBe("deleted");
  await call("GET", one, [slug, pictured], { as });
  await call("GET", list, [slug], { as });
});

it("answers of comment lists, changes, images and likes match their description", async () => {
  const [as, colleague, stranger] = [await member(), await member(), await member()];
  await rbacQuery("UPDATE users SET display_name='Tide Reader' WHERE id=$1", [colleague.id]);
  const { slug, versionId } = await call("POST", "artifacts", [], { as, body: paste });
  await call("PUT", "artifacts/{slug}/sharing", [slug], { as, body: { visibility: "private" } });
  const { siteId } = await call("GET", "artifacts/{slug}/sharing", [slug], { as });
  await rbacQuery(
    "INSERT INTO role_bindings(id,subject_type,subject_user_id,resource_type,resource_site_id,role_id,created_at,updated_at) VALUES('rb_colleague','user',$1,'site',$2,'viewer',1,1)",
    [colleague.id, siteId]);
  await call("POST", "artifacts/{slug}/shares", [slug], { as, body: { mode: "comment" }, status: 201 });

  const list = "artifacts/{slug}/comments", one = list + "/{threadId}", message = one + "/messages/{messageId}";
  const scope = { siteId, versionId, entry: { kind: "main" } };
  const anchor = { kind: "document", schemaVersion: 1, filePath: "index.html" };
  const here = "?versionId=" + versionId;

  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: "#336699" } }).png().toBuffer();
  const form = new FormData();
  form.set("file", new File([new Uint8Array(png)], "chart.png", { type: "image/png" }));
  form.set("scope", JSON.stringify(scope));
  const images = list + "/attachments", image = images + "/{id}";
  const kept = await call("POST", images, [slug], { as, body: form, status: 201 });
  const spare = await call("POST", images, [slug], { as, body: form, status: 201 });
  await call("POST", images, [slug], { body: form, status: 401 });
  await call("POST", images, [slug], { as: stranger, body: form, status: 404 });
  await call("GET", image, [slug, spare.id], { as });
  await call("GET", image, [slug, spare.id], { as: colleague, status: 404 });
  await call("DELETE", image, [slug, spare.id], { as });
  await call("DELETE", image, [slug, spare.id], { as, status: 404 });

  const people = await call("GET", list + "/mentions", [slug], { as, query: here + "&q=Tide" });
  const { userId, label } = people.items[0];
  const input = {
    scope, clientRequestId: randomUUID(), anchor, body: `@${label} check the depth`, attachmentIds: [kept.id],
    mentions: [{ userId, label, start: 0, end: label.length + 1 }],
  };
  const { thread, messages } = await call("POST", list, [slug], { as, body: input, status: 201 });
  const root = messages.items[0];
  await call("POST", list, [slug], { as, body: input });
  await call("POST", list, [slug], { as, body: { ...input, body: "Other", mentions: [] }, status: 409 });
  await call("POST", list, [slug], { as, body: {}, status: 400 });
  await call("POST", list, [slug], { body: input, status: 401 });
  await call("POST", list, [slug], { as: stranger, body: { ...input, mentions: [] }, status: 404 });

  const unread = list + "/unread", seen = { versionId, readerId: as.id };
  await call("POST", unread, [slug], { as, body: { ...seen, through: Date.now() } });
  await new Promise(resolve => setTimeout(resolve, 5));
  const answer = await call("POST", one + "/messages", [slug, thread.id], { as: colleague, body: { clientRequestId: randomUUID(), body: "Done" } });
  const news = await call("GET", unread, [slug], { as, query: here });
  expect(news.messages).toHaveLength(1);
  await call("POST", unread, [slug], { as, body: { ...seen, messageIds: [answer.id] } });
  await call("POST", unread, [slug], { as, body: { ...seen, readerId: colleague.id }, status: 409 });
  await call("POST", unread, [slug], { body: seen, status: 401 });

  const reactions = message + "/reactions", ids = [slug, thread.id, root.id];
  expect(await call("PUT", reactions, ids, { as, body: { emoji: "👍", reacted: true } })).toHaveLength(1);
  await call("PUT", reactions, ids, { as, body: { emoji: "up", reacted: true }, status: 400 });

  const found = await call("GET", list, [slug], { as, query: here + "&q=depth" });
  expect(found.items[0].searchMatch).toBeDefined();
  expect(found.counts).toEqual({ open: 1, resolved: 0 });
  await call("GET", list, [slug], { as, query: here + "&history=true&limit=1" });
  await call("GET", list, [slug], { as, query: here + "&unread=true" });
  await call("GET", list, [slug], { query: here + "&unread=true", status: 404 });
  await call("GET", list, [slug], { as, status: 400 });
  await call("GET", list + "/aggregate", [slug], { as, query: "?sort=oldest" });
  await call("GET", list + "/aggregate", [slug], { as: stranger, status: 404 });
  const choices = await call("GET", list + "/options", [slug], { as });
  expect([choices.versions.length, choices.shares.length, choices.authors.length]).toEqual([1, 1, 1]);
  expect((await call("GET", list + "/overview", [slug], { as, query: here })).items).toHaveLength(1);
  await call("GET", list + "/overview", [slug], { as, status: 400 });
  await call("GET", list + "/overview", [slug], { as, query: here + "&aggregate=true&history=true", status: 400 });
  await call("GET", list + "/permissions", [slug], { as, query: here });
  await call("GET", list + "/permissions", [slug], { as: stranger, query: here, status: 404 });

  const subscription = one + "/subscription";
  await call("GET", subscription, [slug, thread.id], { as });
  await call("GET", subscription, [slug, thread.id], { status: 401 });
  await call("POST", subscription, [slug, thread.id], { as, body: { following: false } });
  await call("POST", subscription, [slug, thread.id], { as, headers: { origin: "http://elsewhere.example.org" }, body: { following: true }, status: 403 });

  const status = one + "/status";
  await call("PATCH", status, [slug, thread.id], { as, body: { expectedRevision: 1, status: "resolved" } });
  await call("PATCH", status, [slug, thread.id], { as, body: { expectedRevision: 1, status: "open" }, status: 409 });
  await call("GET", list, [slug], { as, query: here + "&status=resolved" });

  // An edit that names no mentions drops them, and keeps the images.
  const edited = await call("PATCH", message, ids, { as, body: { expectedRevision: 1, body: "Check again" } });
  expect([edited.content.mentions, edited.attachments.length]).toEqual([undefined, 1]);
  await call("PATCH", message, ids, { as, body: { expectedRevision: 1, body: "Late" }, status: 409 });
  await call("PATCH", message, ids, { as: colleague, body: { expectedRevision: 2, body: "Mine" }, status: 403 });
  await call("DELETE", message, ids, { as, body: { expectedRevision: 2 } });
  await call("DELETE", message, ids, { as, body: {}, status: 400 });
  await call("GET", list + "/overview", [slug], { as, query: here + "&history=true" });

  const settings = "artifacts/{slug}/comment-settings";
  await call("GET", settings, [slug], { as });
  await call("PATCH", settings, [slug], { as, body: { mainPolicy: "members" } });
  await call("GET", settings, [slug], { as: stranger, status: 404 });
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator-of-this-test");
  const operator = { authorization: "Bearer operator-of-this-test", "x-management-reason": "Support request" };
  await call("GET", settings, [slug], { headers: operator });
  await call("PATCH", settings, [slug], { headers: operator, body: { mainPolicy: "off" }, status: 401 });

  const likes = "artifacts/{slug}/likes", liked = { liked: true, activity: true };
  expect((await call("PUT", likes, [slug], { as, body: liked })).activity).toHaveLength(1);
  await call("GET", likes, [slug], { as, query: "?activity=1" });
  await call("GET", likes, [slug], { status: 404 });
  await call("PUT", "artifacts/{slug}/sharing", [slug], { as, body: { visibility: "public" } });
  const sent: { cookie?: string } = {};
  await call("PUT", likes, [slug], { body: { liked: true }, sent });
  expect(sent.cookie).toBeDefined();
});

it("answers of main link, invitation and visit operations match their description", async () => {
  const [as, friend] = [await member(), await member()];
  const { slug } = await call("POST", "artifacts", [], { as, body: { mode: "paste", title: "Survey", html: "<h1>Harbour depths</h1>" } });
  const item = "artifacts/{slug}", main = item + "/main-sharing", grants = item + "/shares/{shareId}/grants";
  const elsewhere = { origin: "http://elsewhere.example.org" };
  await call("GET", main, [slug], { as });
  await call("PUT", main, [slug], { as, headers: elsewhere, body: { action: "stop" }, status: 401 });
  await call("PUT", main, [slug], { as, body: { action: "custom", policy: { audience: "login", comments: true } } });
  const share = (await call("POST", item + "/shares", [slug], { as, body: { policy: "people" }, status: 201 })).share.id;
  await call("POST", grants, [slug, share], { as, body: { userId: friend.id } });
  await call("POST", grants, [slug, share], { as, body: { email: "later@example.org" } });
  await call("POST", grants, [slug, share], { as, headers: elsewhere, body: { userId: friend.id }, status: 401 });
  await call("DELETE", grants, [slug, share], { as, query: "?userId=" + friend.id });
  await call("DELETE", item + "/shares/{shareId}", [slug, share], { as });
  await call("POST", grants, [slug, share], { as, body: { userId: friend.id }, status: 409 });
  await call("GET", item + "/views", [slug], { as, query: "?limit=-1" });
  await call("GET", item + "/views", [slug], { as: friend, status: 403 });
});

it("has sent a request for every operation whose answer is described", () => {
  const ids = ["publishing", "sharing", "discussions"].flatMap(name => {
    const added = JSON.parse(readFileSync(new URL(`../packages/contracts/routes/${name}.json`, import.meta.url), "utf8"));
    return Object.values(added.paths as Record<string, Record<string, Operation>>).flatMap(item => Object.values(item))
      .filter(operation => Object.entries(operation.responses ?? {}).some(([status, answer]) => status < "300" && answer.content))
      .map(operation => operation.operationId);
  });
  expect(ids.filter(id => !covered.has(id))).toEqual([]);
});

it("names the credentials of an anonymous creator where they open a private artifact", async () => {
  const sent: { cookie?: string } = {}, writer = await member();
  const { slug, versionId, editToken } = await call("POST", "artifacts", [], { body: paste, sent });
  const anchor = { kind: "document", schemaVersion: 1, filePath: "index.html" };
  const siteId = String((await rbacQuery("SELECT id FROM sites WHERE slug=$1", [slug]))[0].id);
  const { thread } = await call("POST", "artifacts/{slug}/comments", [slug], { as: writer, status: 201,
    body: { scope: { siteId, versionId, entry: { kind: "main" } }, clientRequestId: randomUUID(), anchor, body: "Unit?" } });
  await rbacQuery("UPDATE sites SET visibility='private' WHERE id=$1", [siteId]);
  const ways = { AnonymousCookie: { cookie: sent.cookie! }, EditToken: { "x-edit-token": editToken } }, found: string[] = [];
  const list = "comments", one = list + "/{threadId}", here = "?versionId=" + versionId;
  const reads = [["likes"], ["permissions"], ["export"], ["preview-address"], [list, here], [list + "/overview", here], [list + "/permissions", here], [list + "/unread", here],
    [list + "/agent-list", here], [list + "/aggregate"], [list + "/options"], [one], [one + "/messages"], [one + "/agent-context"]];
  for (const [read, query = ""] of reads) for (const [scheme, headers] of Object.entries(ways)) {
    const url = home + "/api/v1/artifacts/" + slug + "/" + read.replace("{threadId}", thread.id) + query;
    const { status } = await routes("", new AbortController().signal).request(url, { headers });
    const listed = document.paths["/api/v1/artifacts/{slug}/" + read].get.security.some((entry: object) => scheme in entry);
    if ((status === 200) !== listed) found.push([read, scheme, status].join(" "));
  }
  expect(found).toEqual([]);
});

it("describes the refusal of a quote that the page does not have exactly once", async () => {
  const as = await member(), list = "artifacts/{slug}/comments";
  const { slug, versionId } = await call("POST", "artifacts", [], { as, body: { ...paste, html: "<p>Low water</p><p>Low tide</p>" } });
  const { siteId } = await call("GET", "artifacts/{slug}/sharing", [slug], { as });
  const start = (exact: string) => ({
    scope: { siteId, versionId, entry: { kind: "main" } }, clientRequestId: randomUUID(), body: "Unit?", uniqueQuote: true,
    anchor: { kind: "html", schemaVersion: 1, filePath: "index.html", selector: "body", viewport: { width: 1, height: 1 }, quote: { exact } },
  });
  const { schema } = document.paths["/api/v1/" + list].post.responses[422].content["application/json"];
  for (const [quote, code, count] of [["High", "quote_not_found", 0], ["Low", "quote_not_unique", 2]] as const) {
    const reply = await routes("", new AbortController().signal).request(`${home}/api/v1/artifacts/${slug}/comments`, {
      method: "POST", headers: { "content-type": "application/json", ...as.headers }, body: JSON.stringify(start(quote)) });
    const answer = await reply.json();
    expect([reply.status, answer]).toMatchObject([422, { code, count }]);
    expect(schemaProblems(document, schema, answer)).toEqual([]);
  }
  await call("POST", list, [slug], { as, body: start("Low water"), status: 201 });
});
