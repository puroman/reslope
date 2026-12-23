import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer, request as forwardRequest } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import test from "node:test";
import { disposableDatabase, exec, root, startApi } from "./fixture.mts";
import type { TestContext } from "node:test";
import type { Pool } from "pg";
import type { AddressInfo } from "node:net";

const mount = "/publication-fixture";
const loopback = "127.0.0.1";
const publishLabel = "Packed CLI recovered publication";

async function installCli(folder: any) {
  const { stdout } = await exec("npm", ["pack", "--json", "--pack-destination", folder], {
    cwd: new URL("cli/", root),
    timeout: 45_000,
  });
  const [{ filename }] = JSON.parse(stdout);
  const installed = join(folder, "installed");
  await mkdir(installed);
  await exec("npm", [
    "install", "--prefix", installed, "--omit=dev", "--engine-strict", "--no-audit",
    "--no-fund", "--ignore-scripts", join(folder, filename),
  ], { timeout: 45_000 });
  const binary = join(installed, "node_modules", ".bin", "reslope");
  assert.equal(await realpath(binary), join(installed, "node_modules", "reslope", "bin", "reslope.js"));
  return binary;
}

async function seedPublisher(pool: Pool) {
  const id = "fixture-packed-publisher";
  const token = `ahp_${randomBytes(24).toString("base64url")}`;
  const digest = createHash("sha256").update(token).digest("hex");
  const now = Date.now();
  await pool.query(
    `INSERT INTO users (id, tenant_id, auth_provider, provider_subject, email, email_verified, created_at, updated_at)
     VALUES ($1, 'init', 'packed-fixture', $1, $2, true, $3, $3)`, [id, `${id}@example.test`, now],
  );
  await pool.query("INSERT INTO tenant_members (tenant_id, user_id) VALUES ('init', $1)", [id]);
  await pool.query(
    "INSERT INTO publish_tokens (id, user_id, name, created_at) VALUES ($1, $2, 'Packed CLI fixture', $3)",
    [digest, id, now],
  );
  return token;
}

async function startGateway(t: TestContext) {
  const traffic: any[] = [];
  let upstream!: string;
  let dropNextCommit = false;
  let lostReply: string | undefined;
  const server = createServer((incoming, outgoing) => {
    const target = new URL(incoming.url!, upstream);
    const { method } = incoming;
    const record: { method?: string; path: string; key?: string | string[]; status?: number } = { method, path: target.pathname, key: incoming.headers["idempotency-key"] };
    traffic.push(record);
    const request = forwardRequest(target, {
      method,
      headers: { ...incoming.headers, host: target.host },
    }, response => {
      record.status = response.statusCode;
      if (dropNextCommit && method === "POST" && target.pathname.endsWith("/commit") && response.statusCode === 201) {
        dropNextCommit = false;
        const body: any[] = [];
        response.on("data", chunk => body.push(chunk));
        response.on("end", () => {
          lostReply = Buffer.concat(body).toString("utf8");
          outgoing.destroy();
        });
        response.on("error", error => outgoing.destroy(error));
        return;
      }
      outgoing.writeHead(response.statusCode!, response.headers);
      response.pipe(outgoing);
    });
    request.on("error", error => outgoing.destroy(error));
    incoming.pipe(request);
  });
  server.listen(0, loopback);
  await once(server, "listening");
  t.after(async () => {
    const closed = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    await closed;
  });
  return {
    base: `http://${loopback}:${(server.address() as AddressInfo).port}${mount}`,
    traffic,
    pointAt(base: string) { upstream = new URL(base).origin; },
    loseNextCommitReply() { dropNextCommit = true; },
    get lostReply() { return lostReply; },
  };
}

function cliRunner(folder: any, binary: any, base: string, token: string, { oneShotLimit }: { oneShotLimit?: any } = {}) {
  const env = {
    PATH: [dirname(process.execPath), process.env.PATH].filter(Boolean).join(delimiter),
    RESLOPE_CONFIG_DIR: join(folder, "profile"),
    ...(oneShotLimit ? { RESLOPE_ONE_SHOT_LIMIT: oneShotLimit } : {}),
    RESLOPE_URL: base,
    RESLOPE_TOKEN: token,
  };
  return async (...args: string[]) => {
    try {
      const { stdout, stderr } = await exec(binary, ["--json", ...args], { cwd: folder, env, timeout: 30_000 });
      return { code: 0, stdout, stderr };
    } catch (error: any) {
      if (typeof error.code !== "number") throw error;
      return { code: error.code, stdout: error.stdout, stderr: error.stderr };
    }
  };
}

function result(run: any, code = 0) {
  assert.equal(run.code, code, run.stderr);
  return JSON.parse(run.stdout);
}

async function storedVersions(pool: Pool, slug: string) {
  const { rows } = await pool.query(
    `SELECT v.id FROM versions v JOIN sites s ON v.site_id=s.id WHERE s.slug=$1 ORDER BY v.seq`, [slug],
  );
  return rows.map((row: any) => row.id);
}

function writesSince(gateway: any, start: any) {
  return gateway.traffic.slice(start).filter((record: any) => record.method !== "GET");
}

test("packed and installed CLI publication over the standalone API", { timeout: 150_000 }, async t => {
  const folder = await mkdtemp(join(tmpdir(), "artifact-packed-publication-"));
  let database!: Awaited<ReturnType<typeof disposableDatabase>>;
  let api!: Awaited<ReturnType<typeof startApi>>;
  t.after(async () => {
    try { await api?.stop(); }
    finally {
      try { await database?.close(); }
      finally { await rm(folder, { recursive: true, force: true }); }
    }
  });
  const binary = await installCli(folder);
  database = await disposableDatabase();
  const gateway = await startGateway(t);
  api = await startApi({
    NODE_ENV: "production",
    RESLOPE_API_HOST: loopback,
    RESLOPE_API_PORT: "0",
    RESLOPE_BASE_PATH: mount,
    RESLOPE_PUBLIC_URL: gateway.base,
    RESLOPE_DATABASE_URL: database.url,
    RESLOPE_DATA_DIR: join(folder, "storage"),
    RESLOPE_STORAGE_DRIVER: "local",
    RESLOPE_CREATE_POLICY: "open",
    RESLOPE_DEFAULT_VISIBILITY: "private",
    RESLOPE_RATE_LIMIT: "off",
  });
  gateway.pointAt(api.base);
  const token = await seedPublisher(database.pool);
  const run = cliRunner(folder, binary, gateway.base, token, { oneShotLimit: "1" });
  const runSmall = cliRunner(folder, binary, gateway.base, token);
  const html = join(folder, "index.html");
  await writeFile(html, "<h1>Packed CLI fixture</h1>");

  await t.test("recovers a reply dropped after commit without another version", async () => {
    const args = ["publish", html, "--title", publishLabel, "--operation-key", "packed-lost-reply"];
    gateway.loseNextCommitReply();
    const first = await run(...args);
    assert.equal(first.code, 1, first.stderr);
    assert.ok(gateway.lostReply, `the upstream never returned a committed version: ${first.stderr}`);
    const { slug, versionId } = JSON.parse(gateway.lostReply);
    assert.ok(versionId);
    assert.deepEqual(await storedVersions(database.pool, slug), [versionId]);
    const prior = gateway.traffic.length;
    const recovered = result(await run(...args));
    assert.equal(recovered.slug, slug);
    assert.deepEqual(await storedVersions(database.pool, slug), [versionId]);
    assert.deepEqual(writesSince(gateway, prior), []);
    const commits = gateway.traffic.filter(record => record.method === "POST" && record.path.endsWith("/commit"));
    assert.equal(commits.length, 1);
    assert.match(commits[0].key, /:commit:0$/);
    assert.ok(gateway.traffic.slice(prior).some(record => record.method === "GET" && record.path.includes("/api/operations/") && record.status === 200));
    const { rows } = await database.pool.query("SELECT slug FROM sites WHERE title=$1", [publishLabel]);
    assert.deepEqual(rows, [{ slug }]);
  });

  await t.test("reports a stale expected version as a conflict without saving a third version", async () => {
    const created = result(await runSmall("publish", html, "--title", "Packed CLI stale update", "--operation-key", "packed-stale-create"));
    const [first] = await storedVersions(database.pool, created.slug);
    const replacement = join(folder, "replacement.html");
    await writeFile(replacement, "<h1>Winning update</h1>");
    const winning = result(await run("update", "--expected-version", first, "--operation-key", "packed-winning-update", "--", created.slug, replacement));
    await writeFile(replacement, "<h1>Stale update</h1>");
    const before = gateway.traffic.length;
    const stale = await run("update", "--expected-version", first, "--operation-key", "packed-stale-update", "--", created.slug, replacement);
    assert.equal(stale.code, 4, stale.stderr);
    assert.match(stale.stderr, /error 409/);
    assert.ok(stale.stderr.includes(winning.versionId));
    assert.ok(writesSince(gateway, before).some((record: any) => record.path.endsWith("/commit") && record.status === 409));
    assert.deepEqual(await storedVersions(database.pool, created.slug), [first, winning.versionId]);
  });

  await t.test("retries only failed access and keeps the saved version, metadata and preview", async () => {
    assert.match((await run("update", "--help")).stdout, /--visibility/);
    const prior = gateway.traffic.length;
    const ambiguous = await runSmall("publish", html, "--visibility", "unlisted", "--share", "public");
    assert.equal(ambiguous.code, 2, ambiguous.stderr);
    assert.match(ambiguous.stderr, /independent/i);
    assert.equal(gateway.traffic.length, prior);
    const created = result(await runSmall("publish", html, "--title", "Packed CLI access retry", "--operation-key", "packed-access-create"));
    const { slug } = created;
    const [first] = await storedVersions(database.pool, slug);
    const tag = "packed-publication";
    result(await run("tags", "--", slug, tag));
    result(await run("preview", "--card", JSON.stringify({ headline: "Review", summary: "Fixture preview" }), "--", slug));
    const initialPreview = result(await run("preview", "--", slug));
    assert.equal(initialPreview.source, "card");
    const description = "Changed by the composite publication";
    const replacement = join(folder, "access.html");
    await writeFile(replacement, "<h1>Saved before the access failure</h1>");
    const args = [
      "update", "--expected-version", first, "--operation-key", "packed-access-update",
      "--description", description, "--visibility", "unlisted", "--", slug, replacement,
    ];
    await database.pool.query(`
      CREATE FUNCTION fixture_reject_access() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Synthetic access failure'; END;
      $$;
      CREATE TRIGGER fixture_reject_access BEFORE UPDATE OF visibility ON sites
      FOR EACH ROW WHEN (NEW.visibility = 'unlisted' AND OLD.visibility IS DISTINCT FROM NEW.visibility)
      EXECUTE FUNCTION fixture_reject_access();
    `);
    let saved;
    let savedPreview;
    try {
      const partial = await runSmall(...args);
      saved = result(partial, 5);
      assert.match(saved.visibilityError, /saved|retry/i);
      assert.equal(result(await run("visibility", "--", slug)).visibility, "private");
      assert.deepEqual(await storedVersions(database.pool, slug), [first, saved.versionId]);
      assert.equal(result(await run("description", "--", slug)).description, description);
      assert.deepEqual(result(await run("tags", "--", slug)).tags, [tag]);
      savedPreview = result(await run("preview", "--", slug));
      assert.equal(savedPreview.source, initialPreview.source);
      assert.deepEqual(savedPreview.card, initialPreview.card);
      assert.equal(savedPreview.revision, initialPreview.revision + 1);
    } finally {
      await database.pool.query("DROP TRIGGER fixture_reject_access ON sites; DROP FUNCTION fixture_reject_access()");
    }

    const before = gateway.traffic.length;
    const recovered = result(await runSmall(...args));
    assert.equal(recovered.slug, slug);
    assert.equal(recovered.versionId, saved.versionId);
    assert.equal(recovered.visibilityError, undefined);
    assert.equal(result(await run("visibility", "--", slug)).visibility, "unlisted");
    assert.equal(result(await run("description", "--", slug)).description, description);
    assert.deepEqual(result(await run("tags", "--", slug)).tags, [tag]);
    assert.deepEqual(result(await run("preview", "--", slug)), savedPreview);
    assert.deepEqual(await storedVersions(database.pool, slug), [first, saved.versionId]);
    const retry = writesSince(gateway, before);
    assert.deepEqual(retry.map(({ method, path }: { method: any; path: string }) => [method, path]), [["POST", mount + "/api/v1/publications"]]);
    const requests = gateway.traffic.filter(record => record.method === "POST" && record.path === mount + "/api/v1/publications");
    assert.equal(requests.length, 2);
    assert.ok(requests[0].key);
    assert.equal(requests[0].key, requests[1].key);
  });

  await t.test("publishes a package with requested access through the composite job", async () => {
    const tree = join(folder, "publication-package");
    await mkdir(tree);
    await writeFile(join(tree, "index.html"), "<h1>Package publication</h1>");
    await writeFile(join(tree, "preview.html"), "<h1>Package preview</h1>");
    const before = gateway.traffic.length;
    const published = result(await runSmall(
      "publish", tree, "--operation-key", "packed-package-publication",
      "--description", "Package publication description", "--visibility", "unlisted", "--share", "none",
    ));
    assert.equal(published.kind, "folder");
    assert.equal(published.route, "chunked");
    assert.equal(published.share, null);
    assert.deepEqual(await storedVersions(database.pool, published.slug), [published.versionId]);
    assert.equal(result(await run("visibility", "--", published.slug)).visibility, "unlisted");
    assert.equal(result(await run("description", "--", published.slug)).description, "Package publication description");
    const requests = gateway.traffic.slice(before);
    const publication = requests.find(record => record.method === "POST" && record.path === mount + "/api/v1/publications");
    assert.equal(publication?.status, 202);
    assert.ok(requests.some(record => record.method === "GET" && record.path.startsWith(mount + "/api/uploads/")));
  });
});
