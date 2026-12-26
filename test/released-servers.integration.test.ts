/**
 * The clients of this checkout against the real servers of earlier releases, all running at once with synthetic accounts.
 * RESLOPE_RELEASED_SERVERS_TEST=1 bun --bun vitest run test/released-servers.integration.test.ts
 * It needs the release tags, Docker, or an empty PostgreSQL 18 in RESLOPE_TRANSPORT_TEST_DATABASE_URL, and a built server: bun run --cwd apps/api build
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkServer } from "@reslope/connections/check";
import { RequestError } from "@reslope/connections/requests";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createLinks } from "../apps/desktop/src/links";
import { run } from "../cli/src/cli";
import { ReslopeClient } from "../cli/src/client";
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
    for (const role of roles) {
      const own = join(dir, role.replaceAll(" ", "-"));
      mkdirSync(own);
      servers[role] = await startRelease(releases[role], own, postgres.url);
    }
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
    const code = await run([...args, "--json"], { out: line => out.push(line), err: line => err.push(line), stdin: async () => "" },
      (baseUrl, token) => new ReslopeClient({ baseUrl, token, sleep: async () => {} }));
    return { code, value: out.length ? JSON.parse(out.join("\n")) : undefined, err: err.join("\n") };
  }

  it.each(roles.slice(0, 3))("desktop Get, Send and a change on both sides: %s", async role => {
    const server = servers[role], here = servers.current;
    // 0.3.0 predates app sign-in. The fixture has an owner credential on every release.
    const asOwner = (side: ReleasedServer) => async (path: string, init?: RequestInit) => {
      const url = new URL(path, side.base);
      expect(url.origin).toBe(side.base);
      const headers = new Headers(init?.headers);
      headers.set("authorization", "Bearer " + side.actors.owner.token);
      return fetch(url, { ...init, headers, redirect: "error" });
    };
    const publish = async (side: ReleasedServer, html: string, slug?: string, expected?: string) => {
      const path = "/api/v1/artifacts" + (slug ? "/" + slug + "/versions?expected_version=" + expected : "");
      const answer = await asOwner(side)(path, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "paste", html, title: "Notebook" }) });
      expect(answer.ok, side.release + " " + answer.status).toBe(true);
      return await answer.json() as { slug: string; versionId: string };
    };
    const first = await publish(server, "<p>Original</p>");
    const links = await createLinks(join(dir, "links-" + role), asOwner(here), () => asOwner(server));
    const link = (await links.firstGet({ baseUrl: server.base, accountId: server.actors.owner.id, there: first.slug }))!;
    expect(link).toMatchObject({ state: "same", maySend: true, pair: { there: first.versionId } });
    const edit = await publish(here, "<p>Local edit</p>", link.here, link.pair!.here);
    const sent = (await links.send(link))!;
    expect(sent).toMatchObject({ state: "same", pair: { here: edit.versionId } });
    expect((await (await asOwner(server)("/api/v1/artifacts/" + first.slug)).json()).content).toContain("Local edit");
    await publish(here, "<p>Mine</p>", link.here, edit.versionId);
    const other = await publish(server, "<p>Theirs</p>", first.slug, sent.pair!.there);
    expect(await links.get(link)).toMatchObject({ state: "both-changed", latestThere: other.versionId });
    expect(await links.send(link)).toMatchObject({ state: "both-changed", pair: sent.pair });
  });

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

  it.each(roles)("a folder that changed on both sides stays as it is until the person picks a side: %s", async role => {
    const server = servers[role], [mine, theirs] = ["mine", "theirs"].map(name => join(dir, `${name} ${role}`));
    const cli = async (code: number, ...args: string[]) => {
      const result = await reslope(server, "owner", ...args);
      expect(result.code, `${args.join(" ")}: ${result.err}`).toBe(code);
      return result.value;
    };
    const write = (folder: string, text: string) => writeFileSync(join(folder, "index.html"), text);
    const files = (folder: string) => Object.fromEntries(readdirSync(folder).map(name => [name, readFileSync(join(folder, name), "utf8")]));
    const versions = async () => (await server.database.pool.query("SELECT v.id FROM versions v JOIN sites s ON s.id=v.site_id WHERE s.slug=$1 ORDER BY v.created_at", [slug])).rows.map(row => row.id);
    mkdirSync(mine);
    write(mine, "First");
    const { slug } = await cli(0, "push", mine, "--title", "Folder");
    await cli(0, "pull", slug, theirs);

    write(theirs, "Theirs");
    await cli(0, "push", theirs);
    write(mine, "Mine");
    const before = files(mine), published = await versions();
    expect(published).toHaveLength(2);
    expect(await cli(0, "status", mine)).toMatchObject({ state: "changed-on-both", currentVersionId: published[1] });
    await cli(4, "push", mine);
    await cli(4, "pull", mine);
    expect(files(mine)).toEqual(before);
    expect(await versions()).toEqual(published);

    // My side, first without a server: nothing is lost, and the repeat adds one version.
    const push = ["push", mine, "--expected-version", published[1]];
    await server.offline(async () => {
      const { code, err } = await reslope(server, "owner", ...push);
      expect([code, JSON.parse(err)]).toMatchObject([1, { error: { code: "failed" } }]);
      expect(files(mine)).toEqual(before);
    });
    await cli(0, ...push);
    expect(await versions()).toHaveLength(3);

    // The other folder takes the server's side.
    write(theirs, "Theirs again");
    const edited = files(theirs);
    await cli(4, "pull", theirs);
    expect(files(theirs)).toEqual(edited);
    await cli(0, "pull", theirs, "--take-server");
    expect(files(theirs)["index.html"]).toBe("Mine");
    expect(await cli(0, "status", theirs)).toMatchObject({ state: "same" });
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

  it.each(withSignIn)("a server that is away signs nobody out and holds up no other server: %s", async role => {
    const app = installApp(), server = servers[role], other = servers[withSignIn.find(name => name !== role)!];
    const [here, there] = [(await app.connect(server, "owner")).id, (await app.connect(other, "owner")).id];
    const who = async (id: string, { base }: ReleasedServer) => (await (await app.requests.fetchFor(id)(base + "/api/v1/auth/me")).json()).user.id;
    const publish = () => app.requests.fetchFor(here)(server.base + "/api/v1/artifacts", { method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": key }, body: JSON.stringify({ mode: "paste", html: "<p>Late</p>", title: "Late on " + role }) });
    const key = crypto.randomUUID(), failure = (work: Promise<unknown>) => work.then(() => "no failure", error => error.failure);
    expect(await who(here, server)).toBe(server.actors.owner.id);

    await server.offline(async () => {
      expect(await failure(who(here, server))).toEqual({ ok: false, reason: "offline" });
      expect(await failure(publish())).toEqual({ ok: false, reason: "offline" });
      expect(await who(there, other)).toBe(other.actors.owner.id);
      // The session runs out meanwhile.
      await server.database.pool.query("UPDATE sessions SET revoked_at=$1 WHERE revoked_at IS NULL", [Date.now()]);
    });

    const answers = [await publish(), await publish()];
    expect(answers.map(({ ok }) => ok)).toEqual([true, true]);
    const { rows } = await server.database.pool.query("SELECT slug, owner_id FROM sites WHERE title=$1", ["Late on " + role]);
    expect(rows).toEqual([{ slug: expect.any(String), owner_id: server.actors.owner.id }]);
    for (const answer of answers) expect((await answer.json()).slug).toBe(rows[0].slug);
    expect(app.leaks).toEqual([]);
  });
});
