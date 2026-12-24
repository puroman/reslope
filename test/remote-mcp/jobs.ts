import { expect, it, vi } from "vitest";
import { DELETE } from "@/lib/application/identity/tokens";
import { PUT } from "@/lib/application/upload-file";
import { rbacQuery } from "@/lib/db";
import { getSiteBySlug } from "@/lib/db-sites";
import { listUploadSessionsBefore } from "@/lib/db-uploads";
import { runNextPackageJob } from "@/lib/package-jobs";
import { getPublisher, getStorage } from "@/lib/storage";
import { bearer, draft, encoded, file, member, origin, tokenUrl, type Peer } from "./session";

const tree = (text: string) => [
  { path: "index.html", content: "<p>" + text + "</p>", encoding: "utf8" },
  { path: "notes.txt", content: "log", encoding: "utf8" },
];

async function finish(client: Peer, ticket: { versionId: string; status: string }, context = {}) {
  expect(ticket.status).toBe("queued");
  expect(await runNextPackageJob()).toBe(true);
  const answer = await client.ok("upload_status", { upload_id: ticket.versionId, ...context });
  expect(answer.status).toBe("completed");
  return answer.result;
}

async function installed() {
  const owner = await member();
  const initial = await finish(owner, await owner.ok("publish", { files: tree("Marsh"), share: false }));
  return { owner, slug: initial.slug, expected_version: initial.versionId };
}

it("retains conflicting staging for a deliberate retry against the winning package", async () => {
  const { owner, slug, expected_version } = await installed();
  expect((await owner.ok("export", { slug })).versionId).toBe(expected_version);
  const { upload_id, write } = await draft(owner, { slug });
  await write(file("<p>Lagoon</p>"));
  const winner = await finish(owner, await owner.ok("update", { slug, expected_version, files: tree("Inlet") }));
  const failure = await owner.refused("update", { slug, expected_version, upload_id });
  expect(failure).toMatchObject({ code: "version_conflict", error: expect.stringContaining("Version conflict"), currentVersionId: winner.versionId });
  const visible = async () => (await owner.ok("read", { slug, file: "index.html" })).text;
  expect(await visible()).toContain("Inlet");
  expect(await listUploadSessionsBefore(Date.now() + 1)).toContainEqual(expect.objectContaining({ targetSlug: upload_id }));
  await owner.ok("update", { slug, upload_id, expected_version: failure.currentVersionId });
  expect(await visible()).toContain("Lagoon");
});

it("announces that a retry can replace public content and preserves visibility on success", async () => {
  const { owner, slug, expected_version } = await installed();
  const retry = (await owner.sdk.listTools()).tools.find(t => t.name === "reslope_upload_retry");
  expect(retry?.annotations).toMatchObject({ destructiveHint: true, readOnlyHint: false, openWorldHint: true });
  await owner.ok("set_visibility", { slug, visibility: "public" });
  const queued = await owner.ok("update", { slug, expected_version, files: tree("Salt flats") });
  expect(queued.status).toBe("queued");
  const upload_id = queued.versionId;
  const outage = vi.spyOn(getStorage("package"), "sizeOf").mockRejectedValue(new Error("package unavailable"));
  for (let tries = 3; tries; tries--) {
    await rbacQuery("UPDATE package_jobs SET available_at = 0 WHERE version_id = $1", [upload_id]);
    expect(await runNextPackageJob()).toBe(true);
  }
  outage.mockRestore();
  expect(await owner.ok("upload_status", { upload_id })).toMatchObject({ status: "failed", retryable: true });
  expect((await getSiteBySlug(slug))?.currentVersionId).toBe(expected_version);
  const again = await owner.ok("upload_retry", { upload_id });
  expect(again.status).toBe("queued");
  expect(await runNextPackageJob()).toBe(true);
  expect(await owner.ok("upload_status", { upload_id })).toMatchObject({ status: "completed", result: { slug, versionId: upload_id } });
  expect(await getSiteBySlug(slug)).toMatchObject({ visibility: "public", currentVersionId: upload_id });
  expect((await owner.ok("read", { slug, file: "index.html" })).text).toContain("Salt flats");
});

async function neverCommitted(version: string) {
  expect(await runNextPackageJob()).toBe(true);
  const [job] = await rbacQuery("SELECT retryable, state FROM package_jobs WHERE version_id = $1", [version]);
  expect(job).toMatchObject({ retryable: 0, state: "failed" });
  expect(await rbacQuery("SELECT id FROM versions WHERE id = $1", [version])).toHaveLength(0);
}

it("cancels queued creation permanently when its personal credential is withdrawn", async () => {
  const { ok, headers, id } = await member();
  const job = await ok("publish", { files: [{ path: "notes.txt", content: "unreleased" }], share: false });
  expect(job.status).toBe("queued");
  const request = new Request(tokenUrl + "/" + id, { headers, method: "DELETE" });
  expect((await DELETE(request, { params: Promise.resolve({ id }) })).status).toBe(200);
  await neverCommitted(job.versionId);
});

it("checks the editor link again for each queued update", async () => {
  const { owner, slug, expected_version } = await installed();
  const editor = await member("botanist");
  const { token: share_token, share } = await owner.ok("share", { slug, mode: "edit", policy: "login" });
  const update = (base: string) => editor.ok("update", {
    slug, share_token, expected_version: base, files: [{ path: "notes.txt", content: "harvest" }],
  });
  const saved = await finish(editor, await update(expected_version), { share_token });
  const last = await update(saved.versionId);
  expect(last.status).toBe("queued");
  await owner.ok("revoke_share", { slug, share_id: share.id });
  await neverCommitted(last.versionId);
  expect((await getSiteBySlug(slug))?.currentVersionId).toBe(saved.versionId);
});

it("rejects different HTML under a completed publication key", async () => {
  const { ok, refused } = await member();
  const args = { html: "<p>Headland</p>", operation_key: "chart:headland", share: false };
  const { previewNextStep, ...receipt } = await ok("publish", args);
  expect(previewNextStep).toBeDefined();
  expect(await ok("publish", args)).toEqual(receipt);
  await refused("publish", { ...args, html: "sand" });
  expect((await ok("operation_status", { key: args.operation_key })).result).toEqual(receipt);
});

it("replays both a start and a completed publication after staging cleanup", async () => {
  const client = await member();
  const key = { operation_key: "launch:survey" };
  const { upload_id, write } = await draft(client, key);
  expect((await draft(client, key)).upload_id).toBe(upload_id);
  await write(file("<p>Survey</p>"));
  expect((await client.ok("upload_status", { upload_id })).files).toHaveLength(1);
  const publish = () => client.ok("publish", { upload_id, share: false, operation_key: "save:survey" });
  const { previewNextStep, ...receipt } = await publish();
  expect(previewNextStep).toBeDefined();
  expect(await publish()).toEqual(receipt);
});

it("replaces equal-length staging with the correct bytes on fallback recovery", async () => {
  const { ok, refused, token } = await member();
  vi.stubEnv("RESLOPE_INLINE_UPLOAD_MAX_BYTES", "500");
  const content = "surf".repeat(600);
  const source = { html: content, operation_key: "chart:surf", share: false };
  vi.spyOn(getPublisher(), "measureVersion").mockRejectedValueOnce(new Error("measurement offline"));
  await refused("publish", source);
  const [session] = await rbacQuery("SELECT version_id FROM upload_sessions ORDER BY created_at DESC LIMIT 1");
  const versionId = String(session.version_id);
  const request = new Request(origin + "/api/v1/uploads/" + versionId + "/files/index.html", {
    method: "PUT", body: "sand".repeat(600), headers: { ...bearer(token), origin },
  });
  const overwrite = await PUT(request, { params: Promise.resolve({ versionId, relpath: ["index.html"] }) });
  expect(overwrite.ok).toBe(true);
  const saved = await ok("publish", source);
  const original = await ok("export", { slug: saved.slug, version_id: saved.versionId, path: "index.html" });
  expect(original.base64).toBe(encoded(content));
});

it.each(["html", "tree"])("recovers oversized %s creation and replacement by their original keys", async kind => {
  const client = await member();
  vi.stubEnv("RESLOPE_INLINE_UPLOAD_MAX_BYTES", "500");
  const source = (text: string) => {
    const content = text.repeat(700);
    return kind === "tree" ? { files: tree(content) } : { html: "<p>" + content + "</p>" };
  };
  const status = async (key: string) => (await client.ok("operation_status", { key })).result;
  const create = { ...source("wind"), share: false, operation_key: "survey:wind" };
  const first = await client.ok("publish", create);
  if (kind === "tree") expect((await client.ok("publish", create)).versionId).toBe(first.versionId);
  const { previewNextStep, ...receipt } = kind === "tree" ? await finish(client, first) : first;
  expect(previewNextStep).toBeDefined();
  expect(receipt.slug).toBeTruthy();
  expect(await status(create.operation_key)).toEqual(receipt);
  expect(await client.ok("publish", create)).toEqual(receipt);
  const { slug, versionId } = receipt;
  const replacement = { slug, expected_version: versionId, operation_key: "survey:wave", ...source("wave") };
  const next = await client.ok("update", replacement);
  const saved = kind === "tree" ? await finish(client, next) : next;
  expect(saved.slug).toBe(slug);
  expect(saved.versionId).not.toBe(versionId);
  expect((await status(replacement.operation_key)).versionId).toBe(saved.versionId);
  expect((await client.ok("update", replacement)).versionId).toBe(saved.versionId);
  expect(await rbacQuery("SELECT id FROM sites WHERE slug = $1", [slug])).toHaveLength(1);
  expect(await rbacQuery("SELECT v.id FROM versions v JOIN sites s ON v.site_id = s.id WHERE s.slug = $1", [slug])).toHaveLength(2);
});
