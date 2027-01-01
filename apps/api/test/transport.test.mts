import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createReadStream } from "node:fs";
import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { zipSync } from "fflate";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { disposableDatabase, exec, root, serverEntry, startApi, until } from "./fixture.mts";
import type { Pool } from "pg";

const MiB = 1024 * 1024;
const fixtureEnv = {
  NODE_ENV: "production",
  RESLOPE_STORAGE_DRIVER: "local",
  RESLOPE_CREATE_POLICY: "open",
  RESLOPE_DEFAULT_VISIBILITY: "private",
  RESLOPE_RATE_LIMIT: "off",
  RESLOPE_API_PORT: "0",
};
const digest = (bytes: any) => createHash("sha256").update(bytes).digest("hex");

async function seedIdentity(pool: Pool, label: string, resource: any) {
  const user = `fixture-${label}`;
  const personal = `ahp_${randomBytes(24).toString("base64url")}`;
  const read = `aho_${randomBytes(24).toString("base64url")}`;
  const now = Date.now();
  await pool.query(
    `INSERT INTO users (id, tenant_id, auth_provider, provider_subject, email, email_verified, created_at, updated_at)
     VALUES ($1, 'init', 'transport-fixture', $1, $2, true, $3, $3)`, [user, `${user}@example.test`, now],
  );
  await pool.query("INSERT INTO tenant_members (tenant_id, user_id) VALUES ('init', $1)", [user]);
  await pool.query("INSERT INTO publish_tokens (id, user_id, name, created_at) VALUES ($1, $2, 'Transport fixture', $3)", [digest(personal), user, now]);
  await pool.query(
    `INSERT INTO oauth_tokens (id, kind, grant_id, user_id, client_id, client_name, scope, resource,
      grant_created_at, created_at, expires_at, absolute_expires_at)
     VALUES ($1, 'access', $2, $2, 'transport-fixture', 'Transport fixture', 'artifacts:read', $3, $4, $4, $5, $5)`,
    [digest(read), user, resource, now, now + 60 * 60_000],
  );
  return { user, personal, read };
}

async function jsonResponse(response: any, status: any) {
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  return data;
}

function uploadRequest(url: any, token: string, headers = {}) {
  const request = httpRequest(url, { method: "PUT", headers: { authorization: `Bearer ${token}`, ...headers } });
  request.on("error", () => {});
  return request;
}

async function streamedChunk(url: any, token: string, size: any) {
  const block = new Uint8Array(64 * 1024);
  const body = new ReadableStream({
    pull(controller) {
      if (size === 0) return controller.close();
      const count = Math.min(size, block.length);
      controller.enqueue(block.subarray(0, count));
      size -= count;
    },
  });
  return fetch(url, { method: "PUT", headers: { authorization: `Bearer ${token}` }, body, duplex: "half" } as RequestInit);
}

async function hashFile(path: string) {
  const hash = createHash("sha256");
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest("hex");
}

test("validates the standalone process configuration before listening", async () => {
  const run = (env: any) => exec(process.execPath, [serverEntry], { cwd: root, env: { ...fixtureEnv, ...env } });
  await assert.rejects(run({}), (error: any) => error.code === 1 && /RESLOPE_DATABASE_URL/.test(error.stderr) && !error.stdout.includes("listening"));
  for (const [name, value] of [["COLOR", "#123"], ["THEME", "dark"], ["MARK", "M1"]]) {
    const variable = "RESLOPE_INSTANCE_" + name;
    await assert.rejects(run({ [variable]: value }), (error: Error & { code: number; stderr: string; stdout: string }) =>
      error.code === 1 && error.stderr.includes(variable) && !error.stdout.includes("listening"));
  }
  await assert.rejects(run({ RESLOPE_API_PORT: "foo" }), (error: any) => error.code === 1 && /RESLOPE_API_PORT/.test(error.stderr));
  await assert.rejects(run({ RESLOPE_DB_DRIVER: "sqlite", VITEST: "1" }), (error: any) => error.code === 1 && /requires PostgreSQL/.test(error.stderr));
  await assert.rejects(run({ RESLOPE_DATABASE_URL: "https://transport.test" }), (error: any) => error.code === 1 && /connection URL/.test(error.stderr));
});

test("standalone upload and MCP over a real socket", { timeout: 80_000 }, async t => {
  const dataDir = await mkdtemp(join(tmpdir(), "artifact-api-transport-"));
  let database!: Awaited<ReturnType<typeof disposableDatabase>>;
  let api!: Awaited<ReturnType<typeof startApi>>;
  t.after(async () => {
    try { await api?.stop(); }
    finally {
      await rm(dataDir, { recursive: true, force: true });
      await database?.close();
    }
  });
  database = await disposableDatabase();
  const { url, pool } = database;
  const mount = "/hub";
  const publicUrl = `http://transport.test${mount}`;
  const env = {
    ...fixtureEnv,
    RESLOPE_DATABASE_URL: url,
    RESLOPE_DATA_DIR: dataDir,
    RESLOPE_BASE_PATH: mount,
    RESLOPE_PUBLIC_URL: publicUrl,
    ...(process.env.RESLOPE_ARCHIVE_READER ? { RESLOPE_ARCHIVE_READER: process.env.RESLOPE_ARCHIVE_READER } : {}),
  };
  api = await startApi(env);
  const owner = await seedIdentity(pool, "owner", `${publicUrl}/mcp`);
  const outsider = await seedIdentity(pool, "outsider", `${publicUrl}/mcp`);
  const request = (path: string, { token = owner.personal, headers, ...options }: { token?: string | null; headers?: any; [key: string]: any } = {}) => fetch(api.base + path, {
    ...options, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
  });
  const open = async (input: any) => jsonResponse(await request("/api/v1/uploads", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input),
  }), 201);
  const verifyHealth = async () => {
    const response = await fetch(new URL("/healthz", api.base));
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await jsonResponse(response, 200), { status: "ok" });
  };
  await verifyHealth();
  assert.equal((await fetch(new URL("/mcp", api.base))).status, 404);

  let published!: any;
  await t.test("advertises publication routes and keeps account responses private", async () => {
    for (const [path, allow] of [
      ["/api/v1/publications", "OPTIONS, POST"],
      ["/api/v1/artifacts", "GET, HEAD, OPTIONS, POST"],
      ["/api/v1/artifacts/example/versions", "GET, HEAD, OPTIONS, POST"],
      ["/api/v1/artifacts/example/preview", "DELETE, GET, HEAD, OPTIONS, PUT"],
      ["/api/v1/operations/example", "GET, HEAD, OPTIONS"],
    ]) {
      const options = await request(path, { method: "OPTIONS", token: null });
      assert.equal(options.status, 204, path);
      assert.equal(options.headers.get("allow"), allow, path);
      assert.equal((await request(path, { method: "PATCH", token: null })).status, 405, path);
    }
    const me = await request("/api/v1/auth/me");
    assert.equal(me.status, 200);
    assert.match(me.headers.get("cache-control")!, /no-store/);
    const missing = await request("/api/v1/operations/missing");
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).code, "operation_not_found");
    assert.match(missing.headers.get("cache-control")!, /no-store/);
  });

  await t.test("streams a file without waiting for the socket body to finish", async () => {
    const { versionId } = await open({ title: "Streaming fixture" });
    const path = `/api/v1/uploads/${versionId}/files/nested/data%20%23.txt`;
    const { rows: [session] } = await pool.query("SELECT site_id FROM upload_sessions WHERE version_id=$1", [versionId]);
    const siteDir = join(dataDir, "sites", session.site_id);
    const diskPath = join(siteDir, versionId, "nested", "data #.txt");
    const stagedBytes = async () => {
      const staging = (await readdir(siteDir).catch(() => [])).find(name => name.startsWith("staging_"));
      return staging ? (await stat(join(siteDir, staging, "file")).catch(() => null))?.size : 0;
    };
    const first = Buffer.alloc(MiB, 1);
    const second = Buffer.alloc(MiB, 2);
    const upload = uploadRequest(api.base + path, owner.personal);
    try {
      const received = once(upload, "response", { signal: AbortSignal.timeout(10_000) });
      upload.write(first);
      await until(async () => (await stagedBytes())! > 0, "file bytes to reach storage");
      await assert.rejects(stat(diskPath), { code: "ENOENT" }, "a partial file must not be part of the upload");
      assert.deepEqual((await jsonResponse(await request(`/api/v1/uploads/${versionId}`), 200)).files, []);
      upload.end(second);
      const [response] = await received;
      const chunks = [];
      for await (const piece of response) chunks.push(piece);
      assert.equal(response.statusCode, 200);
      assert.deepEqual(JSON.parse(Buffer.concat(chunks) as unknown as string), { relpath: "nested/data #.txt", bytes: 2 * MiB });
      assert.equal(await hashFile(diskPath), digest(Buffer.concat([first, second])));
    } finally { upload.destroy(); }
  });

  await t.test("keeps the acknowledged prefix after a disconnect and process restart", async () => {
    const archive = zipSync({
      "index.html": Buffer.from("<h1>Transport read fixture</h1>"),
      "assets/tail.bin": Buffer.alloc(5 * MiB, 7),
    }, { level: 0 });
    const { versionId } = await open({ title: "Resume fixture", package: { source: "archive", name: "sample.zip" } });
    const version = `/api/v1/uploads/${versionId}`;
    const chunk = (index: any, final: any) => `${version}/chunks?index=${index}&final=${Number(final)}`;
    const first = archive.subarray(0, 4 * MiB);
    const last = archive.subarray(4 * MiB);
    const sendPart = (path: string, body: any, token = owner.personal) => request(path, { method: "PUT", body, token });
    assert.equal((await sendPart(chunk(0, false), first, outsider.personal)).status, 404);
    const receipt = await jsonResponse(await sendPart(chunk(0, false), first), 200);
    assert.deepEqual(receipt, { path: "original", nextIndex: 1, bytes: first.length, complete: false });

    const traceId = "interrupted-fixture";
    const interrupted = uploadRequest(api.base + chunk(1, true), owner.personal, {
      "content-length": last.length, "cf-ray": traceId,
    });
    try {
      // Keep streaming past authentication so the disconnect interrupts a body read.
      for (let offset = 0; offset < 512 * 1024; offset += 64 * 1024) {
        if (!interrupted.write(last.subarray(offset, offset + 64 * 1024))) {
          await once(interrupted, "drain", { signal: AbortSignal.timeout(5000) });
        }
        await delay(15);
      }
      await verifyHealth();
    } finally { interrupted.destroy(); }
    const aborted = await until(() => api.log().split("\n")
      .filter((line: any) => line.startsWith("[upload-timing] "))
      .map((line: any) => JSON.parse(line.slice("[upload-timing] ".length)))
      .find((record: any) => record.cfRay === traceId), "the server to observe the interrupted part");
    assert.ok(aborted.bytes > 0 && aborted.bytes < last.length, JSON.stringify(aborted));
    await verifyHealth();
    assert.deepEqual(await api.stop(), [0, null], api.log());
    api = await startApi(env);

    const status = await jsonResponse(await request(version), 200);
    const head = await request(version, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), "");
    assert.deepEqual(status.partialFiles, [{
      chunks: [{ bytes: first.length, sha256: digest(first) }], path: "original", nextIndex: 1,
      bytes: first.length, sealed: false, finalized: false,
    }]);
    assert.equal((await request(version, { token: outsider.personal })).status, 404);
    assert.deepEqual(await jsonResponse(await sendPart(chunk(0, false), first), 200), receipt);

    const oversized = { error: "Upload chunk exceeds 4 MiB" };
    assert.deepEqual(await jsonResponse(await sendPart(chunk(1, true), Buffer.alloc(4 * MiB + 1)), 413), oversized);
    assert.deepEqual(await jsonResponse(await streamedChunk(api.base + chunk(1, true), owner.personal, 4 * MiB + 1), 413), oversized);
    assert.equal((await jsonResponse(await request(version), 200)).partialFiles[0].nextIndex, 1);
    assert.deepEqual(await jsonResponse(await sendPart(chunk(1, true), last), 200), {
      path: "original", nextIndex: 2, bytes: archive.length, complete: true,
    });
    const options = { method: "POST", headers: { "content-type": "application/json" }, body: "{}" };
    await jsonResponse(await request(`${version}/commit?async=1`, options), 202);
    const finished = await until(async () => {
      const state = await jsonResponse(await request(version), 200);
      assert.notEqual(state.status, "failed", JSON.stringify(state) + "\n" + api.log());
      return state.status === "completed" && state;
    }, "the package worker to commit the resumed archive");
    published = finished.result;
    const { rows: [site] } = await pool.query("SELECT id FROM sites WHERE slug=$1", [published.slug]);
    const archivePath = join(dataDir, "sites", site.id, versionId, ".artifact-package", "original");
    assert.equal(await hashFile(archivePath), digest(archive));
    assert.equal(published.versionId, versionId);
    await verifyHealth();
  });

  await t.test("uses JSON MCP with bearer challenges, per-tool scope and authorized reads", async () => {
    assert.ok(published, "archive fixture must have been published");
    const rpc = (input: any, token: string | null, headers?: any) => request("/mcp", {
      method: "POST", token, headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...input }),
    });
    const challenge = await rpc({ method: "tools/list" }, null);
    assert.equal(challenge.status, 401);
    assert.equal(challenge.headers.get("cache-control"), "no-store");
    assert.equal(challenge.headers.get("www-authenticate"), `Bearer realm="reslope", resource_metadata="${publicUrl}/.well-known/oauth-protected-resource/mcp", scope="artifacts:read artifacts:write"`);
    assert.equal((await challenge.json()).code, "unauthorized");
    const invalid = await rpc({ method: "tools/list" }, "aho_invalid");
    assert.match(invalid.headers.get("www-authenticate")!, /error="invalid_token"/);
    assert.equal((await jsonResponse(invalid, 401)).code, "invalid_token");
    assert.equal((await rpc({ method: "tools/list" }, owner.read, { origin: "http://unrelated.test" })).status, 403);
    for (const method of ["GET", "HEAD", "DELETE"]) {
      const rejected = await request("/mcp", { method, token: null });
      assert.equal(rejected.status, 405);
      assert.equal(rejected.headers.get("allow"), "POST");
      assert.equal(await rejected.text(), "");
    }
    const options = await request("/mcp", { method: "OPTIONS" });
    assert.equal(options.status, 204);
    assert.equal(options.headers.get("allow"), "DELETE, GET, HEAD, OPTIONS, POST");

    const observed: any[] = [];
    const client = new Client({ name: "transport-test", version: "1" });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(api.base + "/mcp"), {
        requestInit: { headers: { authorization: `Bearer ${owner.read}` } },
        fetch: async (input, init) => {
          const response = await fetch(input, init);
          if (init?.method === "POST" && response.status === 200) observed.push(response.headers.get("content-type"));
          return response;
        },
      }));
      assert.equal(client.getServerVersion()?.name, "reslope");
      const { tools } = await client.listTools();
      assert.ok(tools.some(tool => tool.name === "reslope_read" && tool.annotations?.readOnlyHint));
      const result = await client.callTool({ name: "reslope_read", arguments: { slug: published.slug } });
      assert.equal(Boolean(result.isError), false, JSON.stringify(result));
      assert.match(JSON.parse((result.content as { text: string }[])[0].text).text, /Transport read fixture/);
      assert.ok(observed.length >= 3 && observed.every(value => value?.startsWith("application/json")), JSON.stringify(observed));
    } finally { await client.close(); }

    const denied = await rpc({ method: "tools/call", params: { name: "reslope_publish", arguments: {} } }, owner.read);
    assert.match(denied.headers.get("www-authenticate")!, /error="insufficient_scope"/);
    assert.equal((await jsonResponse(denied, 403)).scope, "artifacts:write");
    const nonOwner = await rpc({ method: "tools/call", params: { name: "reslope_read", arguments: { slug: published.slug } } }, outsider.read);
    assert.equal((await jsonResponse(nonOwner, 200)).result.isError, true);
    const tooLarge = await rpc({ method: "tools/list", padding: "a".repeat(2 * MiB) }, owner.read);
    assert.deepEqual(await jsonResponse(tooLarge, 413), { error: "MCP request exceeds 2 MiB; use file chunks" });
    await verifyHealth();
  });

  await t.test("streams the archive with the single-use ticket advertised by MCP", async () => {
    const client = new Client({ name: "shell-handoff-test", version: "1" });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(api.base + "/mcp"), {
        requestInit: { headers: { authorization: `Bearer ${owner.personal}` } },
      }));
      const tool = async (name: string, args: any) => {
        const result = await client.callTool({ name: `reslope_${name}`, arguments: args });
        assert.equal(Boolean(result.isError), false, JSON.stringify(result));
        return JSON.parse((result.content as { text: string }[])[0].text);
      };
      const { versionId, handoff } = await tool("upload_start", { shell: true, title: "Shell upload fixture" });
      const version = `/api/v1/uploads/${versionId}`;
      const path = `${version}/handoff`;
      const options = await request(path, { method: "OPTIONS", token: null });
      assert.equal(options.status, 204);
      assert.equal(options.headers.get("allow"), "OPTIONS, POST, PUT");
      assert.equal(options.headers.get("access-control-allow-origin"), null);
      for (const method of ["GET", "HEAD", "DELETE"]) {
        assert.equal((await request(path, { method, token: null })).status, 405);
      }
      assert.equal((await request(path, { method: "POST", token: null })).status, 404);
      assert.equal((await request(path, { method: "POST", token: outsider.personal })).status, 404);
      assert.equal((await jsonResponse(await request(path, { method: "POST", token: owner.read }), 403)).code, "insufficient_scope");

      const ticketFrom = (result: any) => {
        const ticket = result.headers["X-Upload-Ticket"];
        assert.match(ticket, /^aup_[A-Za-z0-9_-]{43}$/);
        assert.equal(result.uploadId, versionId);
        assert.equal(result.method, "PUT");
        assert.equal(result.singleUse, true);
        assert.equal(result.archiveName, "site.zip");
        assert.equal(result.url, publicUrl + path);
        assert.equal(result.command, `curl --fail-with-body -sS -T 'site.zip' -H 'X-Upload-Ticket: ${ticket}' '${result.url}'`);
        return ticket;
      };
      const first = ticketFrom(handoff);
      const minted = ticketFrom(await jsonResponse(await request(path, { method: "POST" }), 201));
      const renewed = await tool("upload_link", { upload_id: versionId });
      const ticket = ticketFrom(renewed);
      assert.equal(new Set([first, minted, ticket]).size, 3);
      const refused = (headers: any, token: string | null = null) => request(path, { method: "PUT", token, headers, body: "unused" });
      assert.equal((await refused({}, owner.personal)).status, 401);
      for (const invalid of [`aup_${"x".repeat(43)}`, first, minted]) {
        assert.equal((await refused({ "x-upload-ticket": invalid })).status, 401);
      }
      const other = await open({ package: { source: "archive", name: "other.zip" } });
      const otherPath = `/api/v1/uploads/${other.versionId}/handoff`;
      const ticketHeaders = { "x-upload-ticket": ticket };
      assert.equal((await request(otherPath, { method: "PUT", token: null, headers: ticketHeaders, body: "unused" })).status, 401);
      assert.equal((await request(version, { token: null, headers: ticketHeaders })).status, 404);

      const archive = zipSync({
        "index.html": Buffer.from("<h1>Shell artifact</h1>"),
        "assets/data.bin": Buffer.alloc(3 * MiB, 11),
      }, { level: 0 });
      const archiveFile = join(dataDir, "shell-fixture.zip");
      await writeFile(archiveFile, archive);
      const listener = new URL(api.base);
      const { stdout } = await exec("curl", [
        "--fail-with-body", "-sS", "-T", archiveFile, "-H", `X-Upload-Ticket: ${ticket}`,
        "--noproxy", "*", "--connect-to", `transport.test:80:${listener.hostname}:${listener.port}`, renewed.url,
      ], { timeout: 10_000 });
      const { next, ...receipt } = JSON.parse(stdout);
      assert.match(next, /reslope_publish/);
      const sha256 = digest(archive);
      assert.deepEqual(receipt, { uploaded: true, uploadId: versionId, bytes: archive.length, sha256 });
      const staged = await jsonResponse(await request(version), 200);
      assert.deepEqual(staged.files, [{ relpath: "original", bytes: archive.length, sha256 }]);
      assert.equal((await refused(ticketHeaders)).status, 401);
      assert.equal((await request(path, { method: "POST" })).status, 409);

      const submission = await tool("publish", { upload_id: versionId, visibility: "private" });
      assert.equal(submission.versionId, versionId);
      const finished = await until(async () => {
        const state = await jsonResponse(await request(version), 200);
        assert.notEqual(state.status, "failed", JSON.stringify(state) + "\n" + api.log());
        return state.status === "completed" && state;
      }, "the shell-uploaded archive to publish");
      const { rows: [site] } = await pool.query("SELECT id FROM sites WHERE slug=$1", [finished.result.slug]);
      const original = join(dataDir, "sites", site.id, versionId, ".artifact-package", "original");
      assert.equal(await hashFile(original), sha256);
      const { rows: [audit] } = await pool.query("SELECT owner_key, outcome, bytes, sha256 FROM upload_handoffs WHERE id=$1", [digest(ticket)]);
      assert.deepEqual(audit, { owner_key: `u:${owner.user}`, outcome: "uploaded", bytes: String(archive.length), sha256 });
    } finally { await client.close(); }
  });

  assert.deepEqual(await api.stop(), [0, null], api.log());
  api = await startApi({ ...env, RESLOPE_BASE_PATH: "", RESLOPE_PUBLIC_URL: "" });
  await verifyHealth();
  const rootChallenge = await request("/mcp", { method: "POST", token: null });
  assert.equal(rootChallenge.status, 401);
  assert.ok(rootChallenge.headers.get("Artifact-Agent-Help")!.includes(api.base + "/mcp"));
  assert.ok(rootChallenge.headers.get("www-authenticate")!.includes(`${api.base}/.well-known/oauth-protected-resource/mcp`));
  assert.deepEqual(await api.stop(), [0, null], api.log());
});
