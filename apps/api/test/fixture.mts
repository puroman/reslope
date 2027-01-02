import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { connect, createServer, type AddressInfo, type Socket } from "node:net";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";

export const root = new URL("../../../", import.meta.url);
export const serverEntry = fileURLToPath(new URL("../dist/server.mjs", import.meta.url));
const loopback = "127.0.0.1";
export const exec = promisify(execFile);

export async function until<T>(check: () => T | Promise<T>, label: string): Promise<NonNullable<T>> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const result = await check();
    if (result) return result;
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

export async function disposableDatabase(url = process.env.RESLOPE_TRANSPORT_TEST_DATABASE_URL) {
  let container: string | undefined;
  const removeContainer = () => container ? exec("docker", ["rm", "-f", container]) : Promise.resolve();
  try {
    if (!url) url = await startPostgres();
    return await databaseFixture(url, removeContainer);
  } catch (error) {
    await removeContainer();
    throw error;
  }

  async function startPostgres() {
    const password = randomBytes(24).toString("hex");
    // Bound the lifetime inside Docker even if the runner is killed before it gets the ID.
    // The window tests of the desktop app keep one database for the whole file. Normal teardown still removes it immediately.
    container = (await exec("docker", [
      "run", "--rm", "-d", "-p", `${loopback}::5432`,
      "-e", "POSTGRES_USER=transport", "-e", `POSTGRES_PASSWORD=${password}`, "postgres:18",
      "timeout", "--kill-after=10s", "1h", "docker-entrypoint.sh", "postgres",
    ])).stdout.trim();
    await until(
      () => exec("docker", ["exec", container!, "pg_isready", "-h", loopback, "-U", "transport"]).catch(() => null),
      "PostgreSQL to start",
    );
    const { stdout } = await exec("docker", ["port", container, "5432/tcp"]);
    const port = stdout.trim().match(/^127\.0\.0\.1:(\d+)$/)?.[1];
    if (!port) throw new Error("The fixture needs a loopback-only PostgreSQL port");
    return `postgresql://transport:${password}@${loopback}:${port}/postgres`;
  }
}

async function databaseFixture(url: string, removeContainer: () => Promise<unknown>) {
  const admin = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  await admin.connect();
  try {
    const { rows: [version] } = await admin.query("SHOW server_version_num");
    if (Math.floor(Number(version.server_version_num) / 10_000) !== 18) {
      throw new Error("The transport suite requires PostgreSQL 18");
    }
    const database = `transport_${randomBytes(12).toString("hex")}`;
    await admin.query(`CREATE DATABASE "${database}"`);
    const connection = new URL(url);
    connection.pathname = `/${database}`;
    const pool = new pg.Pool({ connectionString: connection.href });
    const connections = new Set<Promise<unknown>>();
    pool.on("connect", client => {
      const closed = new Promise(resolve => client.once("end", resolve));
      connections.add(closed);
      void closed.then(() => connections.delete(closed));
    });
    return { url: connection.href, pool, async close() {
      try {
        await pool.end();
        await Promise.all(connections);
        await admin.query(`DROP DATABASE "${database}" WITH (FORCE)`);
      } finally {
        await admin.end();
        await removeContainer();
      }
    } };
  } catch (error) {
    await admin.end();
    throw error;
  }
}

/** Forwards PostgreSQL traffic. `cut` drops every socket without a goodbye, as a killed server does. */
export async function databaseRelay(url: string) {
  const target = new URL(url);
  const sockets = new Set<Socket>();
  const server = createServer(inbound => {
    const outbound = connect(Number(target.port || 5432), target.hostname);
    for (const [socket, peer] of [[inbound, outbound], [outbound, inbound]] as const) {
      sockets.add(socket);
      socket.on("error", () => {});
      socket.on("close", () => { sockets.delete(socket); peer.destroy(); });
      socket.pipe(peer);
    }
  });
  await once(server.listen(0, loopback), "listening");
  const relayed = new URL(url);
  relayed.hostname = loopback;
  relayed.port = String((server.address() as AddressInfo).port);
  const cut = () => { for (const socket of sockets) socket.destroy(); };
  return { url: relayed.href, cut, async close() {
    const closed = once(server, "close");
    server.close();
    cut();
    await closed;
  } };
}

export async function startApi(env: NodeJS.ProcessEnv, entry = serverEntry) {
  let log = "";
  const child = spawn(process.execPath, [entry], {
    cwd: new URL("../../../", pathToFileURL(entry)), env, stdio: ["ignore", "pipe", "pipe"],
  });
  child.stderr.on("data", data => { log += data; });
  let base!: string;
  const lines = createInterface({ input: child.stdout });
  lines.on("line", line => {
    log += line + "\n";
    if (line.startsWith("[api] listening on ")) base = line.slice("[api] listening on ".length);
  });
  const exit = once(child, "exit");
  try {
    await Promise.race([
      until(() => base, "the API listener"),
      exit.then(([code, signal]) => { throw new Error(`API exited (${code ?? signal}) before listening:\n${log}`); }),
    ]);
    return {
      base,
      exited: exit,
      async stop() {
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
        const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
        try { return await exit; }
        finally { clearTimeout(timer); }
      },
      log: () => log,
    };
  } catch (error) {
    child.kill("SIGKILL");
    await exit;
    throw error;
  }
}
