import { readFileSync } from "node:fs";
import { gzipSync, zipSync } from "fflate";
import { expect, it } from "vitest";
import { rbacQuery } from "@/lib/db";
import { runNextPackageJob } from "@/lib/package-jobs";
import { routes } from "../apps/api/src/http/listener";
// @ts-expect-error The generator is a plain script without types.
import document from "../scripts/migration/openapi.mjs";
import { home, member, separateAccounts, type Member } from "./fixtures/agent-account";
import { schemaProblems } from "./fixtures/openapi-schema";

separateAccounts();

const covered = new Set<string>();

type Options = { as?: Member; body?: unknown; headers?: Record<string, string>; query?: string; status?: number; sent?: { cookie?: string } };

/** Sends a request to the real handlers and holds the success answer against the description of the operation. */
async function call(method: string, path: string, params: string[] = [], { as, body, headers = {}, query = "", status = 200, sent }: Options = {}) {
  let next = 0;
  const address = "/api/v1/" + path.replace(/\{[^}]+\}/g, () => params[next++]!);
  const raw = body instanceof Uint8Array, form = body instanceof FormData;
  const reply = await routes("", new AbortController().signal).request(home + address + query, {
    method,
    headers: {
      origin: home, ...as?.headers,
      ...(body !== undefined && !form && { "content-type": raw ? "application/octet-stream" : "application/json" }), ...headers,
    },
    body: body === undefined ? undefined : raw ? body as Uint8Array<ArrayBuffer> : form ? body : JSON.stringify(body),
  });
  const name = `${method} /api/v1/${path}`;
  const operation = document.paths["/api/v1/" + path]?.[method.toLowerCase()];
  expect(operation, name + " is described").toBeDefined();
  expect(reply.status, name + " " + (reply.status === status ? "" : await reply.clone().text())).toBe(status);
  const described = operation.responses[status];
  expect(described, `${name} describes ${status}`).toBeDefined();
  const set = reply.headers.get("set-cookie");
  if (sent && set) {
    expect(Object.keys(described.headers ?? {}), name + " describes its cookie").toContain("Set-Cookie");
    sent.cookie = set.split(";")[0];
  }
  // For a refusal it is enough that the status is listed.
  if (status >= 400) return undefined as never;
  const type = reply.headers.get("content-type")!.split(";")[0]!;
  expect(Object.keys(described.content ?? {}), name + " content type").toContain(type);
  covered.add(operation.operationId);
  if (type !== "application/json") return undefined as never;
  const answer = await reply.json();
  expect(schemaProblems(document, described.content[type].schema, answer), name + " " + JSON.stringify(answer)).toEqual([]);
  return answer;
}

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

it("has sent a request for every operation of publishing.json", () => {
  const added = JSON.parse(readFileSync(new URL("../packages/contracts/routes/publishing.json", import.meta.url), "utf8"));
  const ids = Object.values(added.paths as Record<string, Record<string, { operationId: string }>>)
    .flatMap(item => Object.values(item).map(operation => operation.operationId));
  expect(ids.filter(id => !covered.has(id))).toEqual([]);
});
