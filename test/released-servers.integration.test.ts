/**
 * The clients of this checkout against the real servers of earlier releases, all running at once with synthetic accounts.
 * RESLOPE_RELEASED_SERVERS_TEST=1 bun --bun vitest run test/released-servers.integration.test.ts
 * It needs the release tags, Docker, or an empty PostgreSQL 18 in RESLOPE_TRANSPORT_TEST_DATABASE_URL, and a built server: bun run --cwd apps/api build
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkServer } from "@reslope/connections/check";
import { RequestError } from "@reslope/connections/requests";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { run } from "../cli/src/cli";
import { disposableDatabase } from "../apps/api/test/fixture.mjs";
import { CURRENT, installApp, newestRelease, startRelease, type ReleasedServer } from "./fixtures/released-servers";

/** The oldest release the command line supports, the oldest one the apps can sign in to, the newest release and this code. */
const roles = ["oldest", "oldest with app sign-in", "newest", "current"] as const;
type Role = typeof roles[number];
const withSignIn = roles.slice(1);

describe.skipIf(process.env.RESLOPE_RELEASED_SERVERS_TEST !== "1")("clients against released servers", () => {
  const servers = {} as Record<Role, ReleasedServer>;
  let dir: string, postgres: Awaited<ReturnType<typeof disposableDatabase>> | undefined;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "reslope-released-"));
    postgres = await disposableDatabase();
    const releases: Record<Role, string> = { oldest: "v0.3.0", "oldest with app sign-in": "v0.3.1", newest: await newestRelease(), current: CURRENT };
    const started = await Promise.allSettled(roles.map(async role => {
      const own = join(dir, role.replaceAll(" ", "-"));
      mkdirSync(own);
      servers[role] = await startRelease(releases[role], own, postgres!.url);
    }));
    for (const result of started) if (result.status === "rejected") throw result.reason;
    vi.stubEnv("RESLOPE_CONFIG_DIR", join(dir, "profile"));
    for (const key of ["RESLOPE_TENANT", "RESLOPE_SHARE_TOKEN"]) vi.stubEnv(key, undefined);
  }, 240_000);
  afterAll(async () => {
    vi.unstubAllEnvs();
    const stopped = await Promise.allSettled(Object.values(servers).map(server => server.stop()));
    try { await postgres?.close(); } finally { rmSync(dir, { recursive: true, force: true }); }
    for (const result of stopped) if (result.status === "rejected") throw result.reason;
  }, 60_000);

  async function reslope(server: ReleasedServer, account: "owner" | "team", ...args: string[]) {
    vi.stubEnv("RESLOPE_URL", server.base);
    vi.stubEnv("RESLOPE_TOKEN", server.actors[account].token);
    const out: string[] = [], err: string[] = [];
    const code = await run([...args, "--json"], { out: line => out.push(line), err: line => err.push(line), stdin: async () => "" });
    return { code, value: out.length ? JSON.parse(out.join("\n")) : undefined, err: err.join("\n") };
  }

  it.each(roles)("the command line publishes, updates and keeps an artifact private: %s", async role => {
    const server = servers[role], page = join(dir, "page.html");
    const done = async (...args: string[]) => {
      const { code, value, err } = await reslope(server, "owner", ...args);
      expect(code, `${args.join(" ")}: ${err}`).toBe(0);
      return value;
    };
    writeFileSync(page, "<!doctype html><title>Tide</title><p>First table</p>");
    const { slug } = await done("publish", page, "--title", "Tide");
    const { currentVersionId: first } = await done("info", slug);
    writeFileSync(page, "<!doctype html><title>Tide</title><p>Second table</p>");
    await done("update", slug, page, "--expected-version", first);
    expect((await done("info", slug)).currentVersionId).not.toBe(first);
    // Other content, because the same update again only returns the first answer.
    writeFileSync(page, "<!doctype html><title>Tide</title><p>Too late</p>");
    expect((await reslope(server, "owner", "update", slug, page, "--expected-version", first)).code).toBe(4);
    expect(JSON.parse((await reslope(server, "team", "info", slug)).err)).toMatchObject({ error: { code: "not_found" } });
  });

  it.each(roles)("an app is told whether it can work with the server: %s", async role => {
    const read = async (address: string) => {
      const reply = await fetch(address, { redirect: "manual" });
      return { status: reply.status, body: await reply.text() };
    };
    const { base } = servers[role], listed = role === "newest" || role === "current";
    expect(await checkServer(base, true, read)).toHaveProperty("found");
    expect(await checkServer(base, true, read, ["app-session"])).toMatchObject(listed ? { found: { baseUrl: base } } : { problem: "old" });
  });

  it("one app keeps two accounts on each server apart, also when one of them signs out", async () => {
    const app = installApp();
    const people = await Promise.all(withSignIn.flatMap(role => (["owner", "team"] as const).map(async account => {
      const server = servers[role], { id } = await app.connect(server, account), send = app.requests.fetchFor(id);
      const call = (path: string, init?: RequestInit) => send(server.base + path, init);
      const title = `${account} on ${role}`;
      const reply = await call("/api/v1/artifacts", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "paste", html: "<p>Private</p>", title }) });
      expect(reply.status, title).toBeLessThan(300);
      return { id, role, account, title, server, call, slug: (await reply.json()).slug as string };
    })));
    expect(people).toHaveLength(6);
    const works = async ({ call, title, slug, server, account }: typeof people[number]) => {
      expect((await (await call("/api/v1/auth/me")).json()).user.id, title).toBe(server.actors[account].id);
      expect((await call("/api/v1/artifacts/" + slug)).status, title).toBe(200);
    };
    await Promise.all(people.map(works));
    for (const person of people) {
      const other = people.find(({ role, account }) => role === person.role && account !== person.account)!;
      expect((await person.call("/api/v1/artifacts/" + other.slug)).status, person.title).toBe(404);
    }

    // The server ends every window. The app opens new ones by itself.
    for (const { server } of people) await server.database.pool.query("UPDATE sessions SET revoked_at=$1 WHERE revoked_at IS NULL", [Date.now()]);
    await Promise.all(people.map(works));

    const [leaving, staying] = [people.filter(({ account }) => account === "team"), people.filter(({ account }) => account === "owner")];
    for (const { id, call } of leaving) {
      expect(await app.requests.signOut(id)).toMatchObject({ ok: true });
      const refused = await call("/api/v1/auth/me").catch(error => error);
      expect(refused).toBeInstanceOf(RequestError);
      expect(refused.failure).toEqual({ ok: false, reason: "signed-out" });
    }
    await Promise.all(staying.map(works));
    for (const { server, account, title } of leaving) {
      const { rows } = await server.database.pool.query("SELECT id FROM oauth_tokens WHERE user_id=$1 AND revoked_at IS NULL", [server.actors[account].id]);
      expect(rows, title).toEqual([]);
    }
    expect(app.secrets.size).toBeGreaterThan(18);
    expect(app.leaks).toEqual([]);
  });
});
