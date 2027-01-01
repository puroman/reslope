import { createHash, randomBytes, randomInt } from "node:crypto";
import { constants } from "node:fs";
import { chmod, copyFile, lstat, mkdir, mkdtemp, open as openFile, readdir, readFile, rename, rm, statfs, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { basename, dirname, join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { runningFile, type Running } from "../agents/access";
import { replaceFile } from "../store";
import type { Log } from "./log";
import { firstLine, run, within, type Program } from "./programs";
import { spaceOf } from "./space";
import { Ended, type Start } from "./watch";

const socketName = ".s.PGSQL.5432";
/** How long a quit waits. Without the app the database goes on ending, and the keeper then uses force. */
const patience = 15_000;
/** The server ends itself after 5 s. One that hangs is killed, because it would keep the library locked. */
const serverPatience = 6000;
/** Names below this one always lead to this computer. index.ts tells Chromium that it is the address 127.0.0.1, where the server listens, and not ::1, where another program can. */
export const domain = "reslope.localhost";
/** What has to stay free beside a copy of the database, or the new version could not start for that. */
const reserve = 100e6;

const noRoom = (error: unknown) => error instanceof Ended ? error.reason === "disk-full" : ["ENOSPC", "EDQUOT"].includes((error as NodeJS.ErrnoException).code!);

interface Options {
  /** The folder that parts/pack.mjs has made. */
  parts: string;
  /** The library: the database, the files and the address. Only the first start makes something in it, and nothing here repairs or removes any of it, except for the copy before an update. */
  folder: string;
  log: Log;
  /** Takes the proof to the browser session of this library. It is not written anywhere else. `serves` says at any time whether this server still has the address: not from the moment when it has ended or is asked to end, although the rest can take long to stop. */
  open(address: string, proof: string, serves: () => boolean): Promise<void>;
}

const names = (folder: string): Promise<string[]> => readdir(folder).catch(error => {
  if (error.code === "ENOENT") return [];
  throw error;
});

/** Never follow a link into the live database when copying or restoring a library. */
async function checkTree(folder: string, reason: "linked" | "linked-restore") {
  if ((await lstat(folder)).isSymbolicLink()) throw new Ended(reason, `${folder} is a link`);
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isSymbolicLink()) throw new Ended(reason, `${path} is a link`);
    if (entry.isDirectory()) await checkTree(path, reason);
  }
}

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
  /** Tells the agents of this person where the server is. */
  const running = runningFile(folder);
  /** Nothing of the person's environment reaches the programs. */
  const env = { PATH: "/usr/bin:/bin", LC_ALL: "C", TZ: "UTC", TMPDIR: tmpdir() };

  /** Does something while no other app and no database can be in the folder. */
  async function alone(data: string, signal: AbortSignal, work: () => Promise<void>) {
    const keeper = run("db", log, join(parts, "bin/keeper"), [data], { env }), leave = () => keeper.child.stdin!.end();
    signal.addEventListener("abort", leave);
    try {
      signal.throwIfAborted();
      await firstLine(keeper, keeper.child.stdout);
      await work();
    } finally {
      signal.removeEventListener("abort", leave);
      leave();
      await keeper.end;
    }
  }

  /** Gives a folder a name that says nothing. A removal can be cut off, and half a folder must never have the name of a whole one. */
  const putAside = async (data: string, path: string) => rename(path, await mkdtemp(data + ".copy-"));
  /** Those that were not finished, and with `copy` also the one that nobody needs any more. What cannot be removed only takes space, so nothing ends for it. */
  async function removeCopies(data: string, copy?: string) {
    const left = (error: unknown) => say(`An old copy of the database is still there: ${error}`);
    try {
      if (copy && (await names(folder)).includes(basename(copy))) {
        await putAside(data, copy);
        await keep(folder);
      }
      for (const name of await names(folder)) if (name.startsWith(basename(data) + ".copy-")) await rm(join(folder, name), { recursive: true, force: true }).catch(left);
    } catch (error) { left(error); }
  }

  /** Whether a copy beside the database shares its bytes until one of the two changes. */
  async function sharesBytes(data: string, next: string) {
    // Node.js cannot ask for that on macOS, and cp says nothing when it is not possible. The disk of the system can always do it.
    if (process.platform === "darwin") return (await statfs(data)).type === (await statfs("/")).type;
    return copyFile(join(data, "PG_VERSION"), join(next, "PG_VERSION"), constants.COPYFILE_FICLONE_FORCE).then(() => true, () => false);
  }

  /** Made beside its place like a new database, so that half a copy never counts as one. */
  async function makeCopy(data: string, copy: string, signal: AbortSignal) {
    const began = Date.now(), step = async (file: string, values: string[]) => {
      signal.throwIfAborted();
      const program = run("db", log, file, values, { env }), leave = () => program.child.kill();
      signal.addEventListener("abort", leave);
      try { if (await program.end !== 0) throw await program.failure; } finally { signal.removeEventListener("abort", leave); }
    };
    await checkTree(data, "linked");
    await removeCopies(data, copy);
    const next = await mkdtemp(data + ".copy-");
    try {
      const { used = 0, free = Infinity } = await sharesBytes(data, next) ? {} : await spaceOf(data);
      if (used + reserve > free) throw Object.assign(Error(`It takes ${used} bytes, and only ${free} are free`), { code: "ENOSPC" });
      // Shares the bytes where the disk can do that, and makes a full copy elsewhere.
      await step("/bin/cp", [...process.platform === "darwin" ? ["-cRp"] : ["-a", "--reflink=auto"], data + "/.", next]);
      await step(join(parts, "postgres/bin/initdb"), ["--sync-only", "-D", next]);
      await keep(next);
      await rename(next, copy);
      await keep(folder);
      say(`Copied the database before the update, ${Date.now() - began} ms`);
    } catch (error) {
      await removeCopies(data);
      signal.throwIfAborted();
      throw new Ended(noRoom(error) ? "no-room" : "no-copy", `There is no copy of the database: ${error instanceof Error ? error.message : error}`);
    }
  }

  return async (progress, signal, choice) => {
    const began = Date.now(), aborted = new Promise<never>((_done, failed) => signal.addEventListener("abort", () => failed(signal.reason)));
    aborted.catch(() => {});
    /** Waits for one step of the start, but not after a quit. */
    const unlessStopped = <T>(step: Promise<T>) => Promise.race([step, aborted]);
    let database: Program | undefined, server: Program | undefined, answers = false, ending = false, announced = false, before: string | undefined;

    /** The server first, because it still writes to the database. */
    async function stop() {
      ending = true;
      // First, because another program can have the address from the moment when the server has ended.
      if (announced) await rm(running, { force: true }).catch(error => say(`Agents may still look for the library: ${error.message}`));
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
      // One that a crash has left. No other app has the library now.
      await rm(running, { force: true }).catch(error => say(`Agents may look for the library at an old address: ${error.message}`));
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
      const now: Running = { address, pid: child.pid! };
      await replaceFile(running, JSON.stringify(now)).then(() => { announced = true; }, error => say(`Agents cannot reach the library: ${error.message}`));
      say(`Running at ${address}, ${Date.now() - began} ms`);
      return address;
    }

    try {
      const { postgres: version, release } = await readFile(join(parts, "version.json"), "utf8").then(JSON.parse).catch(() => { throw new Ended("parts", "The app has no parts for a library"); });
      const major = parseInt(version), data = join(folder, "database-" + major), copy = data + ".before-update", opened = join(folder, "opened-by.json");
      // The end of the app can come while the copy takes the place of the database.
      if (!(await names(folder)).includes(basename(data))) await rename(copy, data).then(() => keep(folder), error => { if (error.code !== "ENOENT") throw error; });
      const unread = { release: null, copy: true }, there = await names(folder), first = !there.includes(basename(data)),
        // Nothing here means that no version has opened it yet, for example after a first start that failed. Then there is nothing to go back to.
        // `copy` says that the copy which is there is from before the next version. One without it is from an earlier update, or this app has ended while it made it. If nobody can read the file, the copy stays: a new one could be of a database that the next version has changed.
        kept: { release: string | null; copy?: boolean } | undefined = await readFile(opened, "utf8").then(JSON.parse).then(({ release, copy }) => release ? { release, copy } : unread).catch(error => error.code === "ENOENT" ? undefined : unread),
        last = kept?.release;
      const remember = async (now: typeof kept) => {
        await replaceFile(opened, JSON.stringify(now));
        await keep(folder);
      };
      progress("folder", first);
      if (there.some(name => Number(/^database-(\d+)$/.exec(name)?.[1]) > major)) throw new Ended("newer", "The library has a newer database");
      // A new database would hide that the old one is lost, and nothing would lead to the files any more.
      if (first && there.includes("files")) throw new Ended("failed", `The library has files, but no database-${major}`);
      await mkdir(folder, { recursive: true, mode: 0o700 });
      await chmod(folder, 0o700);
      let copied = !!kept?.copy && there.includes(basename(copy));
      if (copied && choice === "put-back") {
        await alone(data, signal, async () => {
          if ((await lstat(data)).isSymbolicLink()) throw new Ended("linked-restore", `${data} is a link`);
          await checkTree(copy, "linked-restore");
          await putAside(data, data);
          await rename(copy, data);
          await keep(folder);
          await removeCopies(data);
        });
        copied = false;
        say("The copy from before the update is the database again");
        if (last !== release) throw Object.assign(new Ended("put-back", "This version has not opened it again"), { before: String(last ?? "") });
      }
      // One that is there is from the last version that could open the library, and this one can have changed the database since.
      if (!first && !copied && last !== undefined && last !== release) {
        if (choice === "no-copy") {
          // From here on the database can be another one, and a copy at the next try would not be from before the update.
          await remember({ release });
        } else {
          progress("copy", first);
          await alone(data, signal, () => makeCopy(data, copy, signal));
          await remember({ release: last, copy: true });
          copied = true;
        }
      }
      if (copied) before = String(last ?? "");
      progress("database", first);
      if (first) await create(data);
      const url = await startDatabase(data);
      progress("library", first);
      const address = await startServer(url);
      // Now this version has opened it, and the way back would lose what the person does from here on.
      if (last !== release || kept?.copy) await remember({ release });
      await removeCopies(data, copy);
      return { address, stop, ended: Promise.race([database!.failure, server!.failure]) };
    } catch (error) {
      await stop();
      const ended = noRoom(error) ? new Ended("disk-full", (error as Error).message) : error;
      throw ended instanceof Ended && before !== undefined ? Object.assign(ended, { before }) : ended;
    }
  };
}
