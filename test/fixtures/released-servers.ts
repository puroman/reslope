import { createHash, randomBytes, webcrypto } from "node:crypto";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { join } from "node:path";
import { createConnections, memoryStores } from "@reslope/connections";
import { createRequests } from "@reslope/connections/requests";
import { createSignIn } from "@reslope/connections/sign-in";
import { seedFeedFixture, type FeedAccount } from "../../apps/api/test/feed-fixture.mjs";
import { disposableDatabase, exec, serverEntry, startApi } from "../../apps/api/test/fixture.mjs";
import { pageFetch } from "./csrf";

/** The code of this checkout, which has to be built already. */
export const CURRENT = "this checkout";

export async function newestRelease() {
  const { stdout } = await exec("git", ["tag", "--list", "v[0-9]*", "--sort=-v:refname"]);
  const tag = stdout.split("\n").find(name => /^v\d+\.\d+\.\d+$/.test(name));
  if (!tag) throw new Error("This test needs the release tags: git fetch --tags");
  return tag;
}

/** Builds the server of a release from its tag, in a folder of its own. */
async function build(release: string, dir: string) {
  if (release === CURRENT) return serverEntry;
  const source = join(dir, "source"), archive = join(dir, "source.tar");
  mkdirSync(source, { recursive: true });
  await exec("git", ["archive", "--output", archive, release]);
  await exec("tar", ["-xf", archive, "-C", source]);
  const bun = (...args: string[]) => exec(process.execPath, args, { cwd: source, maxBuffer: 64 * 1024 * 1024 });
  await bun("install", "--frozen-lockfile", "--ignore-scripts");
  await bun("run", "--cwd", "apps/api", "build");
  return join(source, "apps/api/dist/server.mjs");
}

async function freePort() {
  const probe = createServer();
  await once(probe.listen(0, "127.0.0.1"), "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, "close");
  return port;
}

export type ReleasedServer = Awaited<ReturnType<typeof startRelease>>;

/** The real server of a release with a database, files and an address of its own. */
export async function startRelease(release: string, dir: string, databaseUrl?: string) {
  const entry = await build(release, dir), database = await disposableDatabase(databaseUrl);
  let api: Awaited<ReturnType<typeof startApi>> | undefined;
  const stop = async () => { try { await api?.stop(); } finally { await database.close(); } };
  try {
    const port = await freePort(), base = `http://127.0.0.1:${port}`;
    const env = {
      NODE_ENV: "production", RESLOPE_API_HOST: "127.0.0.1", RESLOPE_API_PORT: String(port), RESLOPE_PUBLIC_URL: base,
      RESLOPE_DATABASE_URL: database.url, RESLOPE_STORAGE_DRIVER: "local", RESLOPE_DATA_DIR: join(dir, "data"),
      RESLOPE_CREATE_POLICY: "login", RESLOPE_DEFAULT_VISIBILITY: "private", RESLOPE_RATE_LIMIT: "off",
      RESLOPE_SIGN_IN_POLICY: "open", RESLOPE_ALLOWED_EMAIL_DOMAINS: "team.example.test",
      // Nobody signs in with the provider here. The server only has to know that sign-in is possible.
      RESLOPE_OIDC_ISSUER: "https://login.example.test", RESLOPE_OIDC_CLIENT_ID: "released", RESLOPE_OIDC_CLIENT_SECRET: randomBytes(24).toString("hex"),
    };
    const start = async () => { api = await startApi(env, entry); };
    await start();
    const { actors } = await seedFeedFixture(database.pool);
    /** Nobody answers at the address while the work runs. The server then starts again with the same data. */
    const offline = async (work: () => Promise<void>) => {
      await api!.stop();
      try { await work(); } finally { await start(); }
    };
    return { release, base, actors, database, offline, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

/** The person's own browser, already signed in: opens the address and allows the app. */
async function approve({ base, actors, database }: ReleasedServer, account: FeedAccount, address: string) {
  const value = randomBytes(32).toString("base64url"), now = Date.now(), later = now + 3_600_000;
  await database.pool.query("INSERT INTO sessions (id, user_id, created_at, last_seen_at, expires_at, absolute_expires_at) VALUES ($1, $2, $3, $3, $4, $4)",
    [createHash("sha256").update(value).digest("hex"), actors[account].id, now, later]);
  const headers = { cookie: "reslope_session=" + value, origin: base }, first = new URL(address), afterLogin = first.searchParams.get("return_to");
  const { search } = afterLogin ? new URL(afterLogin, address) : first;
  const page = await (await fetch(base + "/api/v1/oauth/authorize" + search, { headers })).json();
  if (page.kind !== "consent") throw new Error("Unexpected approval page: " + JSON.stringify(page));
  const answer = await pageFetch(new URL(base).pathname.replace(/\/$/, ""))(base + "/oauth/decision", { method: "POST", redirect: "manual", headers, body: new URLSearchParams({ request: page.requestId, decision: "allow" }) });
  return answer.headers.get("location")!;
}

/** One app with the shared modules, as the desktop and phone apps use them. It notes where every secret came from and went. */
export function installApp() {
  const connections = createConnections(memoryStores()), cookies = new Map<string, { baseUrl: string; subject: string; cookie: string }>();
  const origins = new Map<string, string>(), leaks: string[] = [];
  const send = async (url: string, init: RequestInit) => {
    const { origin } = new URL(url), carried = JSON.stringify([...new Headers(init.headers)]) + decodeURIComponent(String(init.body ?? ""));
    for (const [secret, from] of origins) if (from !== origin && (carried + url).includes(secret)) leaks.push(`a secret of ${from} went to ${origin}`);
    const reply = await fetch(url, init);
    for (const line of reply.headers.getSetCookie()) origins.set(line.split(";")[0].split("=")[1], origin);
    if (url.endsWith("/oauth/token") && reply.ok) {
      const tokens = await reply.clone().json();
      for (const secret of [tokens.access_token, tokens.refresh_token]) origins.set(secret, origin);
    }
    return reply;
  };
  const signIn = createSignIn({ connections, platform: {
    send, randomBytes: length => new Uint8Array(randomBytes(length)),
    sha256: async bytes => new Uint8Array(await webcrypto.subtle.digest("SHA-256", bytes)),
  } });
  const requests = createRequests({ connections, signIn, network: {
    send: (_id, url, init) => send(url, init),
    cookies: {
      read: async id => cookies.get(id) ?? null,
      write: async (id, cookie) => { cookies.set(id, cookie); },
      remove: async id => { cookies.delete(id); },
    },
  } });
  return {
    connections, requests, leaks, secrets: origins,
    async connect(server: ReleasedServer, account: FeedAccount) {
      const attempt = await signIn.start({ baseUrl: server.base, allowInsecureHttp: true, redirectUri: "http://127.0.0.1:4777/signed-in", onlyNew: true });
      const result = await attempt.finish(await approve(server, account, attempt.address));
      if (!result.ok) throw new Error(`Sign-in on ${server.release} failed: ${result.reason}`);
      return result.value.connection;
    },
  };
}
