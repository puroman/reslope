import { createHash, randomBytes, randomInt } from "node:crypto";
import { chmod, lstat, mkdir, mkdtemp, open as openFile, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { replaceFile } from "../store";
import type { Log } from "./log";
import { firstLine, run, within, type Program } from "./programs";
import { Ended, type Start } from "./watch";

const socketName = ".s.PGSQL.5432";
/** How long a quit waits. Without the app the database goes on ending, and the keeper then uses force. */
const patience = 15_000;
/** The server ends itself after 5 s. One that hangs is killed, because it would keep the library locked. */
const serverPatience = 6000;
/** Names below this one always lead to this computer. index.ts tells Chromium that it is the address 127.0.0.1, where the server listens, and not ::1, where another program can. */
export const domain = "reslope.localhost";

interface Options {
  /** The folder that parts/pack.mjs has made. */
  parts: string;
  /** The library: the database, the files and the address. Only the first start makes something in it, and nothing here repairs or removes any of it. */
  folder: string;
  log: Log;
  /** Takes the proof to the browser session of this library. It is not written anywhere else. `serves` says at any time whether this server still has the address: not from the moment when it has ended or is asked to end, although the rest can take long to stop. */
  open(address: string, proof: string, serves: () => boolean): Promise<void>;
}

const names = (folder: string): Promise<string[]> => readdir(folder).catch(error => {
  if (error.code === "ENOENT") return [];
  throw error;
});

/** A new private folder for the database's socket. All those of a library are in one folder, and no other library's. */
async function socketFolder(folder: string) {
  const own = "reslope-" + createHash("sha256").update(folder).digest("hex").slice(0, 12);
  // The system takes at most 103 bytes for the whole path on macOS, and 107 on Linux.
  const place = [process.env.XDG_RUNTIME_DIR, tmpdir(), "/tmp"].find(place => place && Buffer.byteLength(join(place, own, "s-123456", socketName)) <= 103)!;
  const all = join(place, own);
  await mkdir(all, { mode: 0o700 }).catch(error => { if (error.code !== "EEXIST") throw error; });
  const found = await lstat(all);
  if (!found.isDirectory() || found.uid !== userInfo().uid || found.mode & 0o077) throw new Ended("failed", `${all} is not a private folder of this user`);
  const now = await mkdtemp(join(all, "s-"));
  return { now, removeOlder: async () => { for (const name of await readdir(all)) if (join(all, name) !== now) await rm(join(all, name), { recursive: true, force: true }); } };
}

/** Makes sure that new and renamed files in a folder are still there after a power failure. */
async function keep(folder: string) {
  const handle = await openFile(folder);
  try { await handle.sync(); } finally { await handle.close(); }
}

const isFree = (port: number) => new Promise<boolean>(done => {
  const server = createServer().once("error", () => done(false)).listen(port, "127.0.0.1", () => server.close(() => done(true)));
});

/** The same address at every start, because the browser keeps what a page stores by address. */
async function addressOf(folder: string, signal: AbortSignal) {
  const path = join(folder, "address.json"), kept = await readFile(path, "utf8").then(JSON.parse).catch(() => null);
  const name = /^[0-9a-f]{8}$/.test(kept?.name) ? kept.name : randomBytes(4).toString("hex");
  let port = kept?.port;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) port = 0;
  // For a moment it can still belong to the server of the start before.
  for (const end = Date.now() + serverPatience; port && !signal.aborted && !await isFree(port); await pause(100)) if (Date.now() > end) port = 0;
  if (!port) {
    // Below the numbers that systems give to outgoing connections, so that nobody has it by chance at the next start.
    do port = randomInt(20_000, 32_000); while (!await isFree(port));
    await replaceFile(path, JSON.stringify({ name, port }));
  }
  return `http://${name}.${domain}:${port}`;
}

/** Runs the library in `folder`: the keeper with the database, and then the server. */
export function createLibrary({ parts, folder, log, open }: Options): Start {
  const postgres = join(parts, "postgres/bin/postgres"), say = (text: string) => log.write("app", text);
  /** Nothing of the person's environment reaches the programs. */
  const env = { PATH: "/usr/bin:/bin", LC_ALL: "C", TZ: "UTC", TMPDIR: tmpdir() };

  return async (progress, signal) => {
    const began = Date.now(), aborted = new Promise<never>((_done, failed) => signal.addEventListener("abort", () => failed(signal.reason)));
    aborted.catch(() => {});
    /** Waits for one step of the start, but not after a quit. */
    const unlessStopped = <T>(step: Promise<T>) => Promise.race([step, aborted]);
    let database: Program | undefined, server: Program | undefined, answers = false, ending = false;

    /** The server first, because it still writes to the database. */
    async function stop() {
      ending = true;
      if (!database) return;
      const start = Date.now(), left = () => patience - (Date.now() - start), faults: string[] = [];
      if (server) {
        server.child.kill();
        let end = await within(server, serverPatience);
        if (end === undefined) {
          say("The server hangs and is killed");
          server.child.kill("SIGKILL");
          end = await within(server, 1000);
        }
        // Until it listens to this signal, it just ends. It is not ready then, and the database takes back what was not finished.
        if (end !== 0 && end !== "SIGTERM") faults.push(end === undefined ? "the server has not ended yet" : `the server ended with ${end}`);
      }
      database.child.stdin!.end();
      const end = await within(database, left());
      if (end !== 0) faults.push(end === undefined ? "the database has not ended yet" : `the database ended with ${end}`);
      // The keeper also ends with 0 while it still waits for a database that an earlier start has left.
      else if (!answers) faults.push("the database was not ready yet, and an earlier one may still run");
      say(faults.length ? `This was not a clean stop: ${faults.join(", ")}` : `Stopped after ${Date.now() - start} ms`);
    }

    /** Made beside its place and renamed when it is whole, so that a first start that is cut off leaves nothing half done. */
    async function create(data: string) {
      const next = await mkdtemp(data + ".new-");
      let maker: Program | undefined;
      const step = async (file: string, values: string[], input = "") => {
        maker = run("db", log, file, values, { env, input });
        if (await unlessStopped(maker.end) !== 0) throw await maker.failure;
      };
      try {
        // The role that can do everything has no way in: hba.conf below lets in only the app's own. The locale is PostgreSQL's, so an update of the system cannot break an index.
        await step(join(parts, "postgres/bin/initdb"), ["-D", next, "-U", "postgres", "--auth=peer", "--encoding=UTF8", "--locale-provider=builtin", "--locale=C.UTF-8", "--data-checksums", "--no-instructions"]);
        // Without the setting it goes on after an error, and ends with 0.
        const sql = (database: string, text: string) => step(postgres, ["--single", "-c", "exit_on_error=true", "-D", next, database], text);
        await sql("postgres", "CREATE ROLE reslope LOGIN;\nCREATE DATABASE reslope OWNER reslope;\n");
        // Fails if one of the two is not there.
        await sql("reslope", "SET ROLE reslope;\n");
        await keep(next);
        await rename(next, data);
        for (const changed of [folder, dirname(folder)]) await keep(changed);
      } catch (error) {
        maker?.child.kill();
        if (maker) await within(maker, patience);
        await rm(next, { recursive: true, force: true });
        throw error;
      }
      // Those of first starts that the end of the app has cut off.
      for (const name of await names(folder)) if (join(folder, name).startsWith(data + ".new-")) await rm(join(folder, name), { recursive: true, force: true });
    }

    async function startDatabase(data: string) {
      const sockets = await socketFolder(folder), hba = join(sockets.now, "hba.conf"), ident = join(sockets.now, "ident.conf");
      // No password: the system says which user is on the other end of the socket.
      await writeFile(hba, "local reslope reslope peer map=app\n", { mode: 0o600 });
      await writeFile(ident, `app "${userInfo().username.replaceAll('"', '""')}" reslope\n`, { mode: 0o600 });
      const settings = {
        listen_addresses: "", unix_socket_directories: `"${sockets.now}"`, unix_socket_permissions: "0700", hba_file: hba, ident_file: ident,
        shared_buffers: "32MB", max_connections: 30, max_wal_size: "128MB", min_wal_size: "32MB", autovacuum_naptime: "5min", wal_level: "minimal", max_wal_senders: 0,
        // Without this a Mac says that something is on the disk while it is still in the disk's own memory.
        ...process.platform === "darwin" && { wal_sync_method: "fsync_writethrough" },
        // The log file has the time already, and no text of the person's pages.
        log_line_prefix: "", log_checkpoints: "off", log_error_verbosity: "terse", log_min_error_statement: "panic",
      };
      database = run("db", log, join(parts, "bin/keeper"), [data, postgres, ...Object.entries(settings).flatMap(([name, value]) => ["-c", `${name}=${value}`])], { env });
      await unlessStopped(firstLine(database, database.child.stdout));
      answers = true;
      say(`The database is ready, ${Date.now() - began} ms`);
      await sockets.removeOlder();
      return `postgres://reslope@localhost/reslope?host=${encodeURIComponent(sockets.now)}`;
    }

    async function startServer(url: string) {
      const address = await addressOf(folder, signal);
      signal.throwIfAborted();
      server = run("web", log, join(parts, "bin/bun"), ["app/local/local-server.mjs"], { cwd: join(parts, "server"), env: {
        // On macOS Bun otherwise sends a report to its makers when it crashes.
        ...env, DO_NOT_TRACK: "1", NODE_ENV: "production", BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", RESLOPE_ARCHIVE_READER: "../bin/reader",
        RESLOPE_DATABASE_URL: url, RESLOPE_DATA_DIR: join(folder, "files"), RESLOPE_PUBLIC_URL: address,
      } });
      const { child } = server, serves = () => !ending && child.exitCode === null && child.signalCode === null;
      const line = await unlessStopped(firstLine(server, child.stdio[3]));
      let proof: string;
      // Not the error itself, because it quotes the line.
      try { ({ proof } = JSON.parse(line)); } catch { throw new Ended("failed", "The server did not say that it is ready"); }
      await unlessStopped(Promise.race([open(address, proof, serves), server.failure.then(ended => { throw ended; })]));
      say(`Running at ${address}, ${Date.now() - began} ms`);
      return address;
    }

    try {
      const { postgres: version } = await readFile(join(parts, "version.json"), "utf8").then(JSON.parse).catch(() => { throw new Ended("parts", "The app has no parts for a library"); });
      const major = parseInt(version), data = join(folder, "database-" + major), there = await names(folder), first = !there.includes("database-" + major);
      progress("folder", first);
      if (there.some(name => Number(/^database-(\d+)$/.exec(name)?.[1]) > major)) throw new Ended("newer", "The library has a newer database");
      // A new database would hide that the old one is lost, and nothing would lead to the files any more.
      if (first && there.includes("files")) throw new Ended("failed", `The library has files, but no database-${major}`);
      await mkdir(folder, { recursive: true, mode: 0o700 });
      await chmod(folder, 0o700);
      progress("database", first);
      if (first) await create(data);
      const url = await startDatabase(data);
      progress("library", first);
      const address = await startServer(url);
      return { address, stop, ended: Promise.race([database!.failure, server!.failure]) };
    } catch (error) {
      await stop();
      const { code, syscall } = error as NodeJS.ErrnoException;
      throw code === "ENOSPC" || code === "EDQUOT" ? new Ended("disk-full", `${syscall}: ${code}`) : error;
    }
  };
}
