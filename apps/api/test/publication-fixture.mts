import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { seedFeedFixture, type FeedActor } from "./feed-fixture.mts";
import { disposableDatabase, startApi } from "./fixture.mts";

export const mount = "/hub";
const publicUrl = `http://publication.example.test${mount}`;
const transportHeaders = ["connection", "content-length", "content-encoding", "transfer-encoding"];

interface HttpOptions {
  token?: string | null;
  method?: string;
  body?: unknown;
  bytes?: BodyInit;
  key?: string;
  base?: string;
  headers?: HeadersInit;
}

export async function startPublicationFixture(t: TestContext) {
  const dataDir = await mkdtemp(join(tmpdir(), "artifact-publication-"));
  let db!: Awaited<ReturnType<typeof disposableDatabase>>;
  let api!: Awaited<ReturnType<typeof startApi>>;
  t.after(async () => {
    try {
      await api?.stop();
    } finally {
      try { await db?.close(); }
      finally { await rm(dataDir, { recursive: true, force: true }); }
    }
  });
  db = await disposableDatabase();
  api = await startApi({
    NODE_ENV: "production",
    RESLOPE_DATABASE_URL: db.url,
    RESLOPE_API_PORT: "0",
    RESLOPE_API_HOST: "127.0.0.1",
    RESLOPE_BASE_PATH: mount,
    RESLOPE_PUBLIC_URL: publicUrl,
    RESLOPE_STORAGE_DRIVER: "local",
    RESLOPE_DATA_DIR: dataDir,
    RESLOPE_CREATE_POLICY: "open",
    RESLOPE_DEFAULT_VISIBILITY: "private",
    RESLOPE_ALLOWED_EMAIL_DOMAINS: "team.example.test",
    RESLOPE_SIGN_IN_POLICY: "open",
    RESLOPE_RATE_LIMIT: "off",
    ...(process.env.RESLOPE_ARCHIVE_READER ? { RESLOPE_ARCHIVE_READER: process.env.RESLOPE_ARCHIVE_READER } : {}),
  });
  const { actors } = await seedFeedFixture(db.pool);

  function http(path: string, { token = actors.owner.token, method = "GET", body, bytes, key, base = api.base, headers: extraHeaders }: HttpOptions = {}) {
    const headers = new Headers(extraHeaders);
    if (token) headers.set("authorization", `Bearer ${token}`);
    if (body !== undefined) headers.set("content-type", "application/json");
    if (bytes) headers.set("content-type", "application/octet-stream");
    if (key) headers.set("idempotency-key", key);
    return fetch(base + path, {
      method, headers, body: bytes ?? JSON.stringify(body), redirect: "manual", signal: AbortSignal.timeout(10_000),
    });
  }

  // A content-only grant: may publish, may not change access (in production, an edit link).
  async function grantEditor(slug: string, actor = actors.collaborator) {
    await db.pool.query("DELETE FROM role_permissions WHERE role_id='editor' AND permission_code='site.sharing.manage'");
    const result = await db.pool.query(
      `INSERT INTO role_bindings (id,subject_type,subject_user_id,resource_type,resource_site_id,role_id,created_by,created_at,updated_at)
       SELECT id || '-publication-editor','user',$2,'site',id,'editor',owner_id,$3,$3 FROM sites WHERE slug=$1`,
      [slug, actor.id, Date.now()],
    );
    assert.equal(result.rowCount, 1);
  }

  async function promoteEditor(slug: string) {
    const result = await db.pool.query(
      `UPDATE role_bindings SET role_id='site-admin',updated_at=$3,revision=revision+1
       FROM sites WHERE sites.slug=$1 AND resource_site_id=sites.id AND subject_user_id=$2`,
      [slug, actors.collaborator.id, Date.now()],
    );
    assert.equal(result.rowCount, 1);
  }

  async function readOnlyCredential(actor: FeedActor) {
    const token = `aho_${randomBytes(24).toString("base64url")}`;
    const id = createHash("sha256").update(token).digest("hex");
    const now = Date.now();
    await db.pool.query(
      `INSERT INTO oauth_tokens (id,kind,grant_id,user_id,client_id,client_name,scope,resource,
         grant_created_at,created_at,expires_at,absolute_expires_at)
       VALUES ($1,'access',$1,$2,'publication-socket-test','Publication fixture','artifacts:read',$3,$4,$4,$5,$5)`,
      [id, actor.id, publicUrl + "/mcp", now, now + 60_000],
    );
    return token;
  }

  async function durableVersions(slug: string, title: string) {
    const { rows: sites } = await db.pool.query("SELECT id,slug,current_version_id FROM sites WHERE title=$1", [title]);
    assert.equal(sites.length, 1, "the publication must create exactly one site");
    assert.equal(sites[0].slug, slug);
    const { rows } = await db.pool.query("SELECT id FROM versions WHERE site_id=$1 ORDER BY seq DESC", [sites[0].id]);
    assert.equal(sites[0].current_version_id, rows[0]?.id);
    return rows.map(({ id }) => id);
  }

  const readiness = await fetch(new URL("/healthz", api.base));
  assert.equal(readiness.status, 200);
  assert.deepEqual(await readiness.json(), { status: "ok" });
  return { base: api.base, log: api.log, pool: db.pool, actors, http, grantEditor, promoteEditor, readOnlyCredential, durableVersions };
}

export async function readJson(response: Response, expected: number) {
  const text = await response.text();
  assert.equal(response.status, expected, `${new URL(response.url).pathname}: ${text}`);
  assert.match(response.headers.get("content-type") ?? "", /^application\/json\b/);
  return JSON.parse(text);
}

export async function openMcp(t: TestContext, base: string, token: string) {
  const client = new Client({ name: "publication-socket-test", version: "1" });
  t.after(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  }));
  return async (name: string, args: Record<string, unknown>, { error = false }: { error?: boolean } = {}) => {
    const result = await client.callTool({ name: `reslope_${name}`, arguments: args });
    assert.equal(Boolean(result.isError), error, `${name}: ${JSON.stringify(result)}`);
    assert.equal((result.content as { type: string; text: string }[])[0].type, "text");
    const data = JSON.parse((result.content as { type: string; text: string }[])[0].text);
    if (result.structuredContent && !error) assert.deepEqual(result.structuredContent, data);
    return data;
  };
}

export async function loseReply(
  t: TestContext, apiBase: string, matches: (request: IncomingMessage, body: Buffer, result: Buffer) => boolean,
) {
  const { origin, pathname: basePath } = new URL(apiBase);
  let lost: { status: number } | undefined;
  const server = createServer(async (incoming, outgoing) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of incoming) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      const headers = new Headers(incoming.headers as Record<string, string>);
      for (const name of [...transportHeaders, "host"]) headers.delete(name);
      const upstream = await fetch(origin + incoming.url, {
        method: incoming.method,
        headers,
        body: body.length ? body : undefined,
        redirect: "manual",
        signal: AbortSignal.timeout(8000),
      });
      const result = Buffer.from(await upstream.arrayBuffer());
      if (!lost && upstream.ok && matches(incoming, body, result)) {
        lost = { status: upstream.status };
        outgoing.destroy();
        return;
      }
      outgoing.statusCode = upstream.status;
      for (const [name, value] of upstream.headers) {
        if (!transportHeaders.includes(name)) outgoing.setHeader(name, value);
      }
      outgoing.end(result);
    } catch {
      outgoing.destroy();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}${basePath}`, lost: () => lost };
}
