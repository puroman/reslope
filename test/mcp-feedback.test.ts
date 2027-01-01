import { __resetStorageForTests } from "@/lib/storage";
import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { POST as mcp, GET as mcpGet } from "@/lib/mcp/transport";
import { POST as mint } from "@/lib/application/identity/tokens";
import { closeDbForTests } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { mintSession } from "@/lib/session";

const origin = "http://test.local";
const env = ["RESLOPE_DATA_DIR", "RESLOPE_OIDC_ISSUER", "RESLOPE_OIDC_CLIENT_ID", "RESLOPE_OIDC_CLIENT_SECRET", "RESLOPE_CREATE_POLICY", "RESLOPE_DEFAULT_VISIBILITY", "RESLOPE_ALLOWED_EMAIL_DOMAINS"];
let dir: string;
const clients: Client[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mcp-feedback-")); process.env.RESLOPE_DATA_DIR = dir;
  process.env.RESLOPE_OIDC_ISSUER = "https://identity.test"; process.env.RESLOPE_OIDC_CLIENT_ID = "test"; process.env.RESLOPE_OIDC_CLIENT_SECRET = "test";
  process.env.RESLOPE_CREATE_POLICY = "open"; process.env.RESLOPE_DEFAULT_VISIBILITY = "private";
  process.env.RESLOPE_ALLOWED_EMAIL_DOMAINS = "example.test";
});
afterEach(async () => {
  for (const c of clients.splice(0)) await c.close();
  await closeDbForTests();
  __resetStorageForTests();
  rmSync(dir, { recursive: true, force: true });
  for (const k of env) delete process.env[k];
  __resetRateLimitForTests();
});
async function identity(subject: string) {
  const user = await upsertUser({ authProvider: "test", providerSubject: subject, email: `${subject}@example.test`, emailVerified: true });
  const { cookie } = await mintSession(new Request(origin), user.id);
  const headers = { cookie: cookie.split(";")[0], origin, "content-type": "application/json" };
  const response = await mint(new Request(`${origin}/api/v1/me/tokens`, { method: "POST", headers, body: JSON.stringify({ name: subject }) }));
  return { ...await response.json(), cookie: headers.cookie } as { token: string; cookie: string };
}
async function connect(token: string) {
  const c = new Client({ name: "team", version: "1" }); clients.push(c);
  await c.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } }, fetch: async (input, init) => {
    const request = new Request(input, init); return request.method === "POST" ? mcp(request) : mcpGet();
  } }));
  return c;
}
async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name: `reslope_${name}`, arguments: args });
  const content = result.content as { text: string }[];
  return { error: Boolean(result.isError), data: JSON.parse(content[0].text) };
}

async function threads(owner: { cookie: string }, slug: string, siteId: string, versionId: string) {
  const { createComment } = await import("@/lib/comments/service");
  const { uploadCommentAttachment } = await import("@/lib/comments/attachments");
  const request = () => new Request(`${origin}/api/comments`, { method: "POST", headers: { cookie: owner.cookie, origin } });
  const scope = { siteId, versionId, entry: { kind: "main" as const } };
  const sharp = (await import("sharp")).default;
  const bytes = await sharp({ create: { width: 120, height: 80, channels: 3, background: "blue" } }).png().toBuffer();
  const image = await uploadCommentAttachment(request(), slug, scope, new File([new Uint8Array(bytes)], "expected.png"));
  const made = [];
  for (let i = 0; i < 5; i++) {
    __resetRateLimitForTests();
    made.push(await createComment(request(), slug, { scope, anchor: { schemaVersion: 1, kind: "html", filePath: "index.html", selector: "h1", quote: { exact: "Quarterly report" }, viewport: { width: 1200, height: 800 } }, body: `Fix item ${i}`, ...(i === 2 ? { attachmentIds: [image.id] } : {}), clientRequestId: crypto.randomUUID() }));
  }
  __resetRateLimitForTests();
  return { made, image };
}

it("returns every open thread with what an edit needs in one call, then records the result and a reply in one call", async () => {
  const owner = await identity("alice");
  const ca = await connect(owner.token);
  const published = await call(ca, "publish", { html: "<html><body><h1>Quarterly report</h1></body></html>", title: "Q3" });
  const slug = published.data.slug as string;
  const info = (await call(ca, "get_artifact", { slug })).data;
  const { made, image } = await threads(owner, slug, info.site.id, info.version.id);

  const feedback = await call(ca, "feedback", { slug, format: "checklist" });
  expect((await ca.listTools()).tools.find((t) => t.name === "reslope_comment_result")?.annotations?.idempotentHint).toBe(true);
  expect(feedback.error).toBe(false);
  expect(feedback.data).toMatchObject({ dataTrust: "untrusted", slug, versionId: info.version.id, latestVersionId: info.version.id, canEditContent: true, hasMore: false });
  expect(feedback.data.threads).toHaveLength(5);
  const withImage = feedback.data.threads.find((thread: { threadId: string }) => thread.threadId === made[2].detail.thread.id);
  expect(withImage).toMatchObject({ filePath: "index.html", excerpt: expect.any(String), originalVersionId: info.version.id, canRecordResult: true, anchor: { kind: "html", selector: "h1" } });
  expect(withImage.messages[0]).toMatchObject({ isRoot: true, body: "Fix item 2", attachmentIds: [image.id] });
  expect(typeof withImage.revision).toBe("number");
  expect(feedback.data.checklist.split("\n")).toHaveLength(5);
  expect(feedback.data.checklist).toContain(`- [ ] index.html, "`);
  expect(feedback.data.checklist).toContain("Fix item 2 [1 image]");

  const first = await call(ca, "feedback", { slug, limit: 2 });
  expect(first.data.threads).toHaveLength(2); expect(first.data.hasMore).toBe(true);
  const second = await call(ca, "feedback", { slug, limit: 2, cursor: first.data.nextCursor });
  expect(second.data.threads.map((t: { threadId: string }) => t.threadId)).not.toContain(first.data.threads[0].threadId);

  const updated = await call(ca, "update", { slug, expected_version: feedback.data.latestVersionId, html: "<html><body><h1>Quarterly report, fixed</h1></body></html>" });
  const args = { slug, thread_id: withImage.threadId, version_id: updated.data.versionId, expected_revision: withImage.revision, reply: "Addressed in v2" };
  const stale = await call(ca, "comment_result", { ...args, expected_revision: withImage.revision + 5, reply: "Wrongly addressed" });
  expect(stale.error).toBe(true);
  const untouched = (await call(ca, "comment_read", { slug, thread_id: withImage.threadId })).data;
  expect(untouched.messages.items.some((m: { content: { body?: string } }) => m.content.body === "Wrongly addressed")).toBe(false);
  const later = await call(ca, "feedback", { slug, limit: 2, cursor: first.data.nextCursor });
  expect(later.error).toBe(false); expect(later.data.versionId).toBe(first.data.versionId);
  expect(later.data.threads.map((t: { threadId: string }) => t.threadId)).toEqual(second.data.threads.map((t: { threadId: string }) => t.threadId));
  const recorded = await call(ca, "comment_result", args);
  expect(recorded.error).toBe(false);
  expect(recorded.data.reply).toMatchObject({ content: { state: "visible", body: "Addressed in v2" } });
  const again = await call(ca, "comment_result", args);
  expect(again.error).toBe(false); expect(again.data.alreadyRecorded).toBe(true);
  expect(again.data.resultVersionId).toBe(updated.data.versionId); expect(again.data.id).toBe(recorded.data.id);
  expect(Object.keys(again.data).filter((k) => k !== "alreadyRecorded").sort()).toEqual(Object.keys(recorded.data).sort());
  const read = (await call(ca, "comment_read", { slug, thread_id: withImage.threadId })).data;
  expect(read.thread.resultVersionId).toBe(updated.data.versionId);
  expect(read.messages.items.filter((m: { content: { body?: string } }) => m.content.body === "Addressed in v2")).toHaveLength(1);
  const plain = feedback.data.threads.find((thread: { threadId: string }) => thread.threadId === made[0].detail.thread.id);
  const linked = await call(ca, "comment_result", { slug, thread_id: plain.threadId, version_id: updated.data.versionId, expected_revision: plain.revision });
  expect(linked.error).toBe(false); expect(linked.data.reply).toBeUndefined();
});

it("keeps comment permissions: an unrelated user gets an error, and no threads means an empty page with the latest version", async () => {
  const owner = await identity("alice"), other = await identity("bob");
  const ca = await connect(owner.token), cb = await connect(other.token);
  const published = await call(ca, "publish", { html: "<html><body><h1>Private</h1></body></html>", title: "Private", visibility: "private" });
  const slug = published.data.slug as string;
  const empty = await call(ca, "feedback", { slug });
  expect(empty.data).toMatchObject({ threads: [], hasMore: false, latestVersionId: published.data.versionId });
  expect((await call(cb, "feedback", { slug })).error).toBe(true);
});
