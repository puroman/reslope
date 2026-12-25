/**
 * The commands of cli/ against a real server and database, with synthetic accounts. Later commands add their test here.
 * RESLOPE_CLI_SERVER_TEST=1 bun --bun vitest run test/cli-server.integration.test.ts
 * It needs Docker, or an empty PostgreSQL 18 in RESLOPE_TRANSPORT_TEST_DATABASE_URL, and a built server: bun run --cwd apps/api build
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { seedFeedFixture, type FeedAccount } from "../apps/api/test/feed-fixture.mjs";
import { disposableDatabase, startApi } from "../apps/api/test/fixture.mjs";
import { run } from "../cli/src/cli";

describe.skipIf(process.env.RESLOPE_CLI_SERVER_TEST !== "1")("command line against a real server", () => {
  let dir: string, page: string;
  let database: Awaited<ReturnType<typeof disposableDatabase>> | undefined, server: Awaited<ReturnType<typeof startApi>> | undefined;
  let actors: Awaited<ReturnType<typeof seedFeedFixture>>["actors"];

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "reslope-cli-server-"));
    page = join(dir, "index.html");
    writeFileSync(page, "<!doctype html><title>Tide</title><p>Tide table</p>");
    database = await disposableDatabase();
    server = await startApi({
      NODE_ENV: "production", RESLOPE_DATABASE_URL: database.url, RESLOPE_API_HOST: "127.0.0.1", RESLOPE_API_PORT: "0",
      RESLOPE_PUBLIC_URL: "http://cli.example.test", RESLOPE_STORAGE_DRIVER: "local", RESLOPE_DATA_DIR: join(dir, "data"),
      RESLOPE_CREATE_POLICY: "open", RESLOPE_DEFAULT_VISIBILITY: "private", RESLOPE_ALLOWED_EMAIL_DOMAINS: "team.example.test",
      RESLOPE_SIGN_IN_POLICY: "open", RESLOPE_RATE_LIMIT: "off",
    });
    ({ actors } = await seedFeedFixture(database.pool));
    vi.stubEnv("RESLOPE_CONFIG_DIR", join(dir, "profile"));
    vi.stubEnv("RESLOPE_URL", server.base);
    for (const key of ["RESLOPE_TENANT", "RESLOPE_SHARE_TOKEN"]) vi.stubEnv(key, undefined);
  }, 180_000);
  afterAll(async () => {
    vi.unstubAllEnvs();
    try { await server?.stop(); }
    finally {
      try { await database?.close(); }
      finally { rmSync(dir, { recursive: true, force: true }); }
    }
  }, 60_000);

  /** Runs one command as this person, with --json. */
  async function reslope(account: FeedAccount, ...args: string[]) {
    vi.stubEnv("RESLOPE_TOKEN", actors[account].token);
    const out: string[] = [], err: string[] = [];
    const code = await run([...args, "--json"], { out: line => out.push(line), err: line => err.push(line), stdin: async () => "" });
    return { code, value: out.length ? JSON.parse(out.join("\n")) : undefined, err: err.join("\n") };
  }
  async function done(account: FeedAccount, ...args: string[]) {
    const { code, value, err } = await reslope(account, ...args);
    expect(code, `${args.join(" ")}: ${err}`).toBe(0);
    return value;
  }
  const get = (account: FeedAccount, path: string) => fetch(server!.base + path, { headers: { authorization: "Bearer " + actors[account].token } });
  const publish = async (): Promise<string> => (await done("owner", "publish", page, "--title", "Tide")).slug;

  it("comments policy shows and sets who may comment", async () => {
    // The owner's default is what the artifact follows until somebody sets something on it.
    await database!.pool.query(`INSERT INTO sharing_defaults (tenant_id, user_id, audience, comments, updated_at)
      SELECT tenant_id, id, 'tenant', 1, 1 FROM users WHERE id=$1`, [actors.owner.id]);
    const slug = await publish();
    const sharing = async () => (await get("owner", `/api/v1/artifacts/${slug}/main-sharing`)).json();
    const { version } = await (await get("owner", `/api/v1/artifacts/${slug}`)).json();
    const mayComment = async () => {
      const response = await get("team", `/api/v1/artifacts/${slug}/comments/permissions?versionId=${version.id}`);
      expect(response.status).toBe(200);
      return (await response.json()).canCreate;
    };
    expect(await mayComment()).toBe(true);
    const before = await sharing();
    expect(before).toMatchObject({ source: "default", policy: { audience: "tenant", comments: true } });
    expect(await done("owner", "comments", "policy", slug)).toEqual({ slug, mainPolicy: "login", readerAccess: true });

    expect(await done("owner", "comments", "policy", slug, "login")).toMatchObject({ changed: false });
    expect(await done("owner", "comments", "policy", slug, "off", "--dry-run")).toMatchObject({ changed: true, before: "login", dryRun: true });
    expect(await sharing()).toEqual(before);

    expect(await done("owner", "comments", "policy", slug, "off")).toEqual({ slug, mainPolicy: "off", readerAccess: true, changed: true, before: "login", followsSharing: false });
    expect(await sharing()).toMatchObject({ source: "manual", policy: { audience: "tenant", comments: false } });
    expect(await done("owner", "comments", "policy", slug, "members")).toMatchObject({ mainPolicy: "members", before: "off" });
    expect(await done("owner", "comments", "policy", slug)).toMatchObject({ mainPolicy: "members" });
    expect(await mayComment()).toBe(false);

    for (const args of [[], ["off"]]) expect(await reslope("team", "comments", "policy", slug, ...args)).toMatchObject({ code: 1, value: undefined });
    expect(await done("owner", "comments", "policy", slug)).toMatchObject({ mainPolicy: "members" });
  });

  it("views lists who opened an artifact, and counts without the people who run it", async () => {
    const slug = await publish();
    await done("owner", "access", slug, "team");
    expect(await done("owner", "views", slug)).toMatchObject({ slug, views: [], summary: { opens: 0, uniqueViewers: 0, lastViewedAt: null } });
    for (const account of ["owner", "team"] as const) expect((await get(account, `/api/v1/artifacts/${slug}?view=reader`)).status).toBe(200);
    // The server records an open after it has answered.
    await vi.waitFor(async () => expect((await done("owner", "views", slug)).views).toHaveLength(2), { timeout: 10_000, interval: 200 });
    const { views, summary } = await done("owner", "views", slug);
    expect(views.map((view: { userId: string }) => view.userId).sort()).toEqual([actors.owner.id, actors.team.id].sort());
    expect(summary).toMatchObject({ opens: 1, uniqueViewers: 1, windowMs: 604_800_000 });
    expect((await done("owner", "views", slug, "--limit", "1")).views).toHaveLength(1);
    expect(await reslope("team", "views", slug)).toMatchObject({ code: 1, value: undefined });
  });
});
