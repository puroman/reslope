/**
 * The commands of cli/ against a real server and database, with synthetic accounts. Later commands add their test here.
 * RESLOPE_CLI_SERVER_TEST=1 bun --bun vitest run test/cli-server.integration.test.ts
 * It needs Docker, or an empty PostgreSQL 18 in RESLOPE_TRANSPORT_TEST_DATABASE_URL, and a built server: bun run --cwd apps/api build
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { seedFeedFixture, type FeedAccount } from "../apps/api/test/feed-fixture.mjs";
import { disposableDatabase, startApi } from "../apps/api/test/fixture.mjs";
import { run } from "../cli/src/cli";

describe.skipIf(process.env.RESLOPE_CLI_SERVER_TEST !== "1")("command line against a real server", () => {
  const operator = { token: randomBytes(24).toString("hex") };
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
      RESLOPE_SIGN_IN_POLICY: "open", RESLOPE_RATE_LIMIT: "off", RESLOPE_PUBLISH_API_TOKEN: operator.token,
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
  type Caller = FeedAccount | { token: string };
  async function reslope(caller: Caller, ...args: string[]) {
    vi.stubEnv("RESLOPE_TOKEN", (typeof caller === "string" ? actors[caller] : caller).token);
    const out: string[] = [], err: string[] = [];
    const code = await run([...args, "--json"], { out: line => out.push(line), err: line => err.push(line), stdin: async () => "" });
    return { code, value: out.length ? JSON.parse(out.join("\n")) : undefined, err: err.join("\n") };
  }
  async function done(caller: Caller, ...args: string[]) {
    const { code, value, err } = await reslope(caller, ...args);
    expect(code, `${args.join(" ")}: ${err}`).toBe(0);
    return value;
  }
  const get = (account: FeedAccount, path: string) => fetch(server!.base + path, { headers: { authorization: "Bearer " + actors[account].token } });
  // The same file and title again would return the first artifact.
  let published = 0;
  const publish = async (): Promise<string> => (await done("owner", "publish", page, "--title", "Tide " + ++published)).slug;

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

  /** Somebody else renames the link between the read and the write of this command. */
  async function conflicts(slug: string, id: string, ...args: string[]) {
    const send = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        vi.unstubAllGlobals();
        await send(input, { ...init, body: JSON.stringify({ label: "Theirs" }) });
      }
      return send(input, init);
    });
    try {
      const conflict = await reslope("owner", "access", "links", "update", slug, id, ...args);
      expect(conflict).toMatchObject({ code: 4, value: undefined, err: expect.stringContaining("share_revision_conflict") });
    } finally { vi.unstubAllGlobals(); }
  }

  it("access links changes the people on a link and keeps everybody else", async () => {
    const slug = await publish(), { team, collaborator } = actors, second = "collaborator@team.example.test", later = "later@team.example.test";
    const { share: { id }, token } = await done("owner", "access", "links", "create", slug, "--to", "member@team.example.test", later);
    const update = async (...args: string[]) => (await done("owner", "access", "links", "update", slug, id, ...args)).link.people;
    const people = async () => (await done("owner", "access", "links", "list", slug)).links[0].people;
    const opens = async (account: FeedAccount) => (await (await get(account, "/api/v1/shares/" + token)).json()).kind;
    await database!.pool.query("UPDATE users SET email_verified=false WHERE id=$1", [team.id]);
    try {
      const before = await people();
      expect(before).toHaveLength(2);
      expect(before).toEqual(expect.arrayContaining([expect.objectContaining({ userId: team.id, email: null, pending: false }), expect.objectContaining({ userId: null, email: later, pending: true })]));
      const after = await update("--add", second);
      expect(after).toHaveLength(3);
      expect(after).toEqual(expect.arrayContaining([...before, expect.objectContaining({ userId: collaborator.id })]));
      expect([await opens("team"), await opens("collaborator")]).toEqual(["read", "read"]);

      await conflicts(slug, id, "--remove", second);
      await conflicts(slug, id, "--add", "other@team.example.test");
      expect(await people()).toEqual(after);

      expect(await update("--remove", team.id)).toHaveLength(2);
      expect([await opens("team"), await opens("collaborator")]).toEqual(["forbidden", "read"]);
    } finally { await database!.pool.query("UPDATE users SET email_verified=true WHERE id=$1", [team.id]); }
  });

  it("access links creates a link for people, changes it in place and revokes it", async () => {
    const slug = await publish(), { team, collaborator } = actors, [invited, second, later] = ["member", "collaborator", "later"].map(name => name + "@team.example.test");
    const { share: { id }, token, url, people } = await done("owner", "access", "links", "create", slug, "--to", invited);
    expect(people).toMatchObject([{ userId: team.id, email: invited, pending: false }]);
    /** What somebody gets who opens the link. */
    const opens = async (account: FeedAccount) => (await (await get(account, "/api/v1/shares/" + token)).json()).kind;
    const update = (...args: string[]) => done("owner", "access", "links", "update", slug, id, ...args);
    const list = async (...args: string[]) => (await done("owner", "access", "links", "list", slug, ...args)).links;
    expect([await opens("team"), await opens("collaborator")]).toEqual(["read", "forbidden"]);

    const before = await list();
    expect(before).toMatchObject([{ id, policy: "people", mode: "view", label: null, expiresAt: null, status: "live", people: [{ email: invited }] }]);
    for (const shown of [before, await done("owner", "info", slug, "--shares")]) expect(JSON.stringify(shown)).not.toContain(token);
    expect(await list("--show-urls")).toMatchObject([{ id, url }]);

    // Terms and people. The preview says the same and saves nothing.
    const change = ["--label", "Board", "--mode", "comment", "--expires", "30", "--add", second, later, "--remove", invited];
    const preview = await update(...change, "--dry-run");
    expect(await list()).toEqual(before);
    const changed = await update(...change);
    // People who are saved together come back in no particular order.
    const more = [expect.stringMatching(new RegExp(`(?=.*${second})(?=.*${later})`)), expect.stringContaining("can read its comments"), expect.stringContaining("can comment")];
    expect(preview).toMatchObject({ changed: true, dryRun: true, moreAccess: more, link: { label: "Board", mode: "comment" } });
    expect(changed).toMatchObject({ changed: true, moreAccess: more, link: { id, label: "Board", mode: "comment", policy: "people" } });
    expect([changed.link]).toEqual(await list());
    expect(changed.link.people).toHaveLength(2);
    expect(changed.link.people).toEqual(expect.arrayContaining([expect.objectContaining({ userId: collaborator.id, pending: false }), expect.objectContaining({ userId: null, email: later, pending: true })]));
    expect(changed.link.expiresAt).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    expect([await opens("team"), await opens("collaborator")]).toEqual(["forbidden", "read"]);
    expect(await update("--label", "Board", "--mode", "comment", "--add", second, "--remove", invited)).toMatchObject({ changed: false });
    expect((await update("--expires", "never", "--version-id", (await done("owner", "versions", slug)).currentVersionId)).link).toMatchObject({ expiresAt: null, versionId: expect.any(String) });

    // A passcode: only in the file, and only the newest one opens the link.
    const file = join(dir, "passcode.txt"), unlock = async (passcode: string) => (await fetch(`${server!.base}/api/v1/shares/${token}/unlock`, {
      method: "POST", headers: { "content-type": "application/json", origin: new URL(url).origin }, body: JSON.stringify({ passcode }),
    })).status;
    const locked = await update("--policy", "passcode", "--out", file), first = readFileSync(file, "utf8").trim();
    expect(locked).toMatchObject({ passcodeFile: file, link: { policy: "passcode", hasPasscode: true } });
    expect(JSON.stringify(locked)).not.toContain(first);
    expect(await unlock(first)).toBe(200);
    const { passcode } = await update("--new-passcode", "--show-passcode");
    expect([await unlock(first), await unlock(passcode)]).toEqual([403, 200]);

    await conflicts(slug, id, "--label", "Mine", "--policy", "public");
    expect(await list()).toMatchObject([{ label: "Theirs", policy: "passcode" }]);

    for (const args of [["list", slug], ["update", slug, id, "--mode", "edit"]]) expect(await reslope("team", "access", "links", ...args)).toMatchObject({ code: 1, value: undefined });
    await done("owner", "access", "links", "revoke", slug, id);
    expect(await list()).toMatchObject([{ id, status: "revoked" }]);
    expect(await reslope("owner", "access", "links", "update", slug, id, "--label", "Again")).toMatchObject({ code: 1, err: expect.stringContaining("share_revoked") });
    expect(await unlock(passcode)).not.toBe(200);
  });

  it("admin disables and enables an account, and its old token stays without effect", async () => {
    const person = { id: "usr_cli_leaver", email: "leaver@team.example.test", token: "" }, address = person.email.toUpperCase();
    const issueToken = async () => {
      const token = "ahp_" + randomBytes(24).toString("base64url");
      await database!.pool.query("INSERT INTO publish_tokens (id, user_id, name, created_at) VALUES ($1, $2, 'Laptop', 1)", [createHash("sha256").update(token).digest("hex"), person.id]);
      return { token };
    };
    await database!.pool.query(`INSERT INTO users (id, tenant_id, auth_provider, provider_subject, email, email_verified, display_name, created_at, updated_at)
      SELECT $1, tenant_id, 'oidc', $1, $2, true, 'Leaver', 1, 1 FROM users WHERE id=$3`, [person.id, person.email, actors.owner.id]);
    await database!.pool.query("INSERT INTO tenant_members (tenant_id, user_id) SELECT tenant_id, id FROM users WHERE id=$1", [person.id]);
    const old = await issueToken();
    const { slug } = await done(old, "publish", page, "--title", "Tide of the leaver");
    await done(old, "access", slug, "unlisted");
    const opens = async () => (await fetch(`${server!.base}/api/v1/artifacts/${slug}?view=reader`)).status;
    expect(await opens()).toBe(200);

    const [listed] = (await done(operator, "admin", "users", "list", "--query", "LEAVER@", "--sort", "storage")).accounts;
    expect(listed).toMatchObject({ id: person.id, email: person.email, emailVerified: true, isAdmin: false, artifactCount: 1, disabledAt: null, disabledReason: null });
    expect(listed.storageBytes).toBeGreaterThan(0);
    expect(listed.workspaces).toEqual([{ id: listed.defaultWorkspaceId, name: "Fixture Team" }]);

    // Nobody but the operator, and a preview changes nothing.
    const disable = ["admin", "users", "disable", address, "--reason", "Left the company"];
    for (const args of [["admin", "status"], ["admin", "users", "list"], [...disable, "--yes"]])
      expect(await reslope("owner", ...args)).toMatchObject({ code: 1, value: undefined, err: expect.stringContaining("administrator_required") });
    expect(await reslope(operator, ...disable)).toMatchObject({ code: 2, value: undefined });
    expect(await done(operator, ...disable, "--dry-run")).toMatchObject({ dryRun: true, changed: true });
    expect(await done(old, "whoami")).toMatchObject({ tokenStatus: "ok", email: person.email });

    const before = (await done(operator, "admin", "status")).accounts;
    const disabled = await done(operator, ...disable, "--yes");
    expect(disabled).toMatchObject({ changed: true, before: { disabledAt: null }, account: { id: person.id, disabledAt: expect.any(Number), disabledReason: "Left the company" } });
    expect((await done(operator, "admin", "status")).accounts).toEqual({ ...before, disabled: before.disabled + 1 });
    expect((await done(operator, "admin", "users", "list", "--disabled")).accounts).toEqual([disabled.account]);
    expect((await reslope(old, "whoami")).code).toBe(3);
    expect(await opens()).toBe(200);
    expect(await done(operator, ...disable, "--yes")).toEqual({ account: disabled.account, changed: false });

    expect(await done(operator, "admin", "users", "enable", person.id, "--reason", "Came back")).toMatchObject({ changed: true, account: { disabledAt: null, disabledReason: null } });
    expect((await reslope(old, "whoami")).code).toBe(3);
    expect(await done(await issueToken(), "whoami")).toMatchObject({ tokenStatus: "ok" });
    expect(await done(operator, "admin", "users", "enable", address)).toMatchObject({ changed: false });

    const { entries } = await done(operator, "admin", "log", "--target", address);
    expect(entries).toMatchObject([{ action: "user.enable", actorKind: "token", targetId: person.id, reason: "Came back" }, { action: "user.disable", reason: "Left the company" }]);
    expect(await done(operator, "admin", "log", "--target", person.id, "--limit", "1")).toMatchObject({ olderMayExist: true, entries: [{ action: "user.enable" }] });
  });

  it("admin sets a default workspace, and passes on what the server refuses", async () => {
    const { collaborator, guest } = actors;
    const created = await fetch(server!.base + "/api/v1/tenants", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + operator.token },
      body: JSON.stringify({ slug: "design", name: "Design", adminUserId: collaborator.id }) });
    expect(created.status).toBe(201);
    const { id } = await created.json(), find = async (user: string) => (await done(operator, "admin", "users", "list", "--limit", "200")).accounts.find((row: { id: string }) => row.id === user);
    const before = await find(actors.team.id), set = (workspace: string, ...args: string[]) => done(operator, "admin", "users", "set-workspace", "member@team.example.test", workspace, ...args);
    expect(await set(id, "--dry-run")).toMatchObject({ changed: true, dryRun: true });
    expect(await find(actors.team.id)).toEqual(before);
    const { account, effects } = await set(id);
    expect(account).toMatchObject({ defaultWorkspaceId: id, workspaces: expect.arrayContaining([...before.workspaces, { id, name: "Design" }]) });
    expect(effects.join()).toContain("joins Design");
    expect(await find(actors.team.id)).toMatchObject({ defaultWorkspaceId: id });
    expect(await set(id)).toMatchObject({ changed: false });
    expect((await set(before.defaultWorkspaceId)).effects.join()).not.toContain("joins");

    expect(await reslope(operator, "admin", "users", "set-workspace", guest.id, id)).toMatchObject({ code: 1, err: expect.stringContaining("Guests can only publish in the shared workspace") });
    expect(await reslope(operator, "admin", "users", "set-workspace", guest.id, "nowhere")).toMatchObject({ code: 1, err: expect.stringContaining("Design") });
    expect(await reslope(operator, "admin", "users", "disable", collaborator.id, "--reason", "Left", "--yes")).toMatchObject({ code: 1, err: expect.stringContaining("Assign another active") });
    expect(await done("collaborator", "whoami")).toMatchObject({ tokenStatus: "ok" });
  });
});
