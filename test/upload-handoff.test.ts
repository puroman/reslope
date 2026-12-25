import { afterEach, beforeEach, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { unzipSync, zipSync } from "fflate";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { POST as mcp, GET as mcpGet } from "@/lib/mcp/transport";
import { POST as mintToken } from "@/lib/application/identity/tokens";
import { POST as mintHandoff, PUT as handoffPut } from "@/lib/application/upload-handoff";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { runNextPackageJob } from "@/lib/package-jobs";
import { servePreviewFile } from "@/lib/preview";
import { mintSession } from "@/lib/session";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { consumeUploadHandoff, HANDOFF_TTL_MS } from "@/lib/upload-handoff";
import { handoffCommands } from "@/lib/application/upload-handoff";

const origin = "http://test.local";
let dir: string;
const clients: Client[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "upload-handoff-")); process.env.RESLOPE_DATA_DIR = dir;
  process.env.RESLOPE_OIDC_ISSUER = "https://identity.test"; process.env.RESLOPE_OIDC_CLIENT_ID = "test"; process.env.RESLOPE_OIDC_CLIENT_SECRET = "test";
  process.env.RESLOPE_CREATE_POLICY = "open"; process.env.RESLOPE_DEFAULT_VISIBILITY = "private";
  __resetRateLimitForTests();
});
afterEach(async () => {
  for (const c of clients.splice(0)) await c.close();
  await closeDbForTests(); rmSync(dir, { recursive: true, force: true });
  for (const k of ["RESLOPE_OIDC_ISSUER", "RESLOPE_OIDC_CLIENT_ID", "RESLOPE_OIDC_CLIENT_SECRET", "RESLOPE_CREATE_POLICY", "RESLOPE_DEFAULT_VISIBILITY"]) delete process.env[k];
});

async function identity(subject: string) {
  const user = await upsertUser({ authProvider: "test", providerSubject: subject, email: `${subject}@example.test`, emailVerified: true });
  const { cookie } = await mintSession(new Request(origin), user.id);
  const headers = { cookie: cookie.split(";")[0], origin, "content-type": "application/json" };
  const response = await mintToken(new Request(`${origin}/api/v1/me/tokens`, { method: "POST", headers, body: JSON.stringify({ name: subject }) }));
  expect(response.status).toBe(201);
  return { ...await response.json() as { token: string }, headers };
}
async function connect(token: string) {
  const c = new Client({ name: "handoff", version: "1" }); clients.push(c);
  await c.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } }, fetch: async (input, init) => {
    const request = new Request(input, init); return request.method === "POST" ? mcp(request) : mcpGet();
  } }));
  return c;
}
async function call(c: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await c.callTool({ name: `reslope_${name}`, arguments: args });
  const content = result.content as { text: string }[];
  return { error: Boolean(result.isError), data: (() => { try { return JSON.parse(content[0].text); } catch { return { error: content[0].text }; } })(), guidance: content[1]?.text };
}
function curl(url: string, ticket: string | undefined, bytes: Uint8Array) {
  const versionId = decodeURIComponent(new URL(url).pathname.split("/")[4]);
  const headers = new Headers({ "user-agent": "curl/8.7.1", "x-real-ip": "203.0.113.7", "content-length": String(bytes.byteLength) });
  if (ticket) headers.set("x-upload-ticket", ticket);
  return handoffPut(new Request(url, { method: "PUT", headers, body: new Blob([Buffer.from(bytes)]) }), { params: Promise.resolve({ versionId }) });
}
function builtApp() {
  const bundle = new Uint8Array(440 * 1024).map((_, i) => 32 + (i % 90));
  const font = new Uint8Array(30 * 1024).map((_, i) => (i * 37) % 256);
  return zipSync({
    "orb/index.html": Buffer.from('<!doctype html><html><head><link rel="stylesheet" href="assets/app.css"></head><body><div id="root"></div><script src="assets/app.js"></script></body></html>'),
    "orb/assets/app.js": bundle, "orb/assets/app.css": Buffer.from("body{margin:0}"), "orb/fonts/inter.woff2": font,
    "orb/icons/orb.svg": Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), "orb/onboarding_fixes_v4.md": Buffer.from("# Notes"),
  });
}

it("publishes a built multi-file app from the shell without the bytes passing through MCP", async () => {
  const alice = await identity("alice"); const c = await connect(alice.token);
  const started = await call(c, "upload_start", { shell: true, title: "Cloud Onboarding Live Orb" });
  expect(started.error, JSON.stringify(started.data)).toBe(false);
  const { versionId, handoff } = started.data;
  expect(handoff).toMatchObject({ uploadId: versionId, method: "PUT", archiveName: "site.zip", singleUse: true, url: `${origin}/api/v1/uploads/${versionId}/handoff` });
  const ticket: string = handoff.headers["X-Upload-Ticket"];
  expect(ticket).toMatch(/^aup_[A-Za-z0-9_-]{43}$/);
  expect(handoff.command).toBe(`curl --fail-with-body -sS -T 'site.zip' -H 'X-Upload-Ticket: ${ticket}' '${handoff.url}'`);
  expect(handoff.pack).toContain("zip -qr");
  expect(JSON.stringify(started.data)).not.toContain(alice.token);
  expect(Date.parse(handoff.expiresAt) - Date.now()).toBeLessThanOrEqual(HANDOFF_TTL_MS);
  expect(started.guidance).toMatch(/upload_id/);

  const zip = builtApp();
  expect((await curl(handoff.url, undefined, zip)).status).toBe(401);
  expect((await curl(handoff.url, "aup_" + "x".repeat(43), zip)).status).toBe(401);
  const sent = await curl(handoff.url, ticket, zip);
  expect(sent.status).toBe(200);
  const sha256 = createHash("sha256").update(zip).digest("hex");
  expect(await sent.json()).toMatchObject({ uploaded: true, uploadId: versionId, bytes: zip.byteLength, sha256 });
  expect((await curl(handoff.url, ticket, zip)).status).toBe(401);

  const [audit] = await rbacQuery("SELECT * FROM upload_handoffs WHERE version_id=$1", [versionId]);
  expect(audit).toMatchObject({ outcome: "uploaded", used_ip: "203.0.113.7", used_user_agent: "curl/8.7.1", sha256 });
  expect(Number(audit.bytes)).toBe(zip.byteLength);
  expect(audit.owner_key).toMatch(/^u:/);
  expect(JSON.stringify(audit)).not.toContain(ticket);
});

it.runIf(process.env.ARCHIVE_INTEGRATION === "1")("publishes the shell-uploaded app, opening on its index.html despite the wrapping folder", async () => {
  const alice = await identity("alice"); const c = await connect(alice.token);
  const { versionId, handoff } = (await call(c, "upload_start", { shell: true, title: "Cloud Onboarding Live Orb" })).data;
  expect((await curl(handoff.url, handoff.headers["X-Upload-Ticket"], builtApp())).status).toBe(200);
  const published = await call(c, "publish", { upload_id: versionId, visibility: "private" });
  expect(published.error, JSON.stringify(published.data)).toBe(false);
  expect(published.data.status).toBe("queued");
  expect(await runNextPackageJob()).toBe(true);
  const status = await call(c, "upload_status", { upload_id: versionId });
  expect(status.data.status).toBe("completed");
  const { slug } = status.data.result;
  const landing = await servePreviewFile(slug, [], { root: "/api/preview/key/" });
  expect(landing.status).toBe(307);
  expect(landing.headers.location).toBe("/api/preview/key/index.html");
  expect((await servePreviewFile(slug, ["assets", "app.js"])).status).toBe(200);

});

it("scopes tickets to their owner and upload, supersedes them, and expires them", async () => {
  const alice = await identity("alice"), bob = await identity("bob");
  const ca = await connect(alice.token), cb = await connect(bob.token);
  const { versionId, handoff } = (await call(ca, "upload_start", { shell: true, package: { source: "archive", name: "orb.tar.gz" } })).data;
  expect(handoff.archiveName).toBe("orb.tar.gz");
  expect(handoff.pack).toBe("tar -czf 'orb.tar.gz' -C <folder> .");
  expect((await call(cb, "upload_link", { upload_id: versionId })).error).toBe(true);
  const other = (await call(ca, "upload_start", { shell: true })).data;
  expect((await curl(other.handoff.url, handoff.headers["X-Upload-Ticket"], new Uint8Array([1]))).status).toBe(401);

  const fresh = (await call(ca, "upload_link", { upload_id: versionId })).data;
  expect(fresh.headers["X-Upload-Ticket"]).not.toBe(handoff.headers["X-Upload-Ticket"]);
  expect((await curl(handoff.url, handoff.headers["X-Upload-Ticket"], new Uint8Array([1]))).status).toBe(401);

  const later = Date.now() + HANDOFF_TTL_MS + 1;
  expect(await consumeUploadHandoff(new Request(fresh.url, { method: "PUT" }), versionId, fresh.headers["X-Upload-Ticket"], later)).toBeNull();
  expect(await consumeUploadHandoff(new Request(fresh.url, { method: "PUT" }), versionId, fresh.headers["X-Upload-Ticket"])).not.toBeNull();
});

it("only hands off archive uploads, for signed-in owners", async () => {
  const alice = await identity("alice"); const c = await connect(alice.token);
  expect((await call(c, "upload_start", { shell: true, package: { source: "folder" } })).error).toBe(true);
  const folder = (await call(c, "upload_start", { title: "Tree" })).data.versionId;
  const refused = await call(c, "upload_link", { upload_id: folder });
  expect(refused.error).toBe(true);
  expect(JSON.stringify(refused.data)).toMatch(/archive/);
  const anon = await mintHandoff(new Request(`${origin}/api/v1/uploads/${folder}/handoff`, { method: "POST", headers: { origin } }), { params: Promise.resolve({ versionId: folder }) });
  expect(anon.status).toBe(404);
});

it("quotes the archive name for POSIX shells", () => {
  const { command, pack } = handoffCommands("it's.zip", "https://a.example/api/v1/uploads/ver_1/handoff", "aup_t");
  expect(command).toBe(`curl --fail-with-body -sS -T 'it'\\''s.zip' -H 'X-Upload-Ticket: aup_t' 'https://a.example/api/v1/uploads/ver_1/handoff'`);
  expect(pack).toContain(`'../it'\\''s.zip'`);
});

it("packs a folder afresh each time, without files deleted since", () => {
  const { pack } = handoffCommands("it's.zip", "https://a.example/handoff", "aup_t"), folder = join(dir, "report");
  const packs = (from: string) => {
    execFileSync("sh", ["-c", pack.replace("<folder>", from).split("   #")[0]], { cwd: dir, stdio: "pipe" });
    return Object.keys(unzipSync(readFileSync(join(dir, "it's.zip")))).sort();
  };
  mkdirSync(folder);
  writeFileSync(join(folder, "index.html"), "<h1>Report</h1>");
  writeFileSync(join(folder, "customers.csv"), "name");
  expect(packs("report")).toEqual(["customers.csv", "index.html"]);
  rmSync(join(folder, "customers.csv"));
  expect(packs("report")).toEqual(["index.html"]);
  rmSync(join(dir, "it's.zip"));
  expect(() => packs("missing")).toThrow();
  expect(existsSync(join(dir, "it's.zip"))).toBe(false);
});
