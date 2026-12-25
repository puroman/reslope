// Trial: what the main process of the app does for "This Mac". app.mjs <parts> <library>. Runs under Electron's Node.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const [, , parts, library] = process.argv, began = performance.now(), took = {};
const say = event => process.stdout.write(JSON.stringify(event) + "\n");
const step = name => { took[name] = Math.round(performance.now() - began); };
const database = join(library, "database"), postgres = join(parts, "postgres/bin/postgres");
/** Nothing of the person's environment reaches the programs. */
const env = { PATH: "/usr/bin:/bin", TZ: "UTC", LC_ALL: "C", TMPDIR: tmpdir() };
const run = (file, args, input) => new Promise((done, failed) => {
  const child = spawn(file, args, { env, stdio: ["pipe", "ignore", "pipe"] });
  let log = "";
  child.stderr.on("data", part => { log += part; });
  child.once("error", failed).once("exit", code => code === 0 ? done() : failed(new Error(`${file} ended with ${code}\n${log}`)));
  child.stdin.end(input);
});

mkdirSync(library, { recursive: true, mode: 0o700 });
// The path of a socket has at most 103 characters on macOS and 107 on Linux, so it is not in the library.
const sockets = join(tmpdir(), "reslope-" + createHash("sha256").update(library).digest("hex").slice(0, 12));
mkdirSync(sockets, { recursive: true, mode: 0o700 });
const at = lstatSync(sockets);
if (!at.isDirectory() || at.uid !== process.getuid() || at.mode & 0o077) throw new Error("The folder for the socket belongs to somebody else.");

const first = !existsSync(database);
if (first) {
  // Made beside its place, so that a first start that is cut off leaves nothing half done.
  const next = database + ".next";
  rmSync(next, { recursive: true, force: true });
  await run(join(parts, "postgres/bin/initdb"), ["-D", next, "-U", "postgres", "--auth=peer", "--locale-provider=builtin", "--locale=C.UTF-8", "--encoding=UTF8", "--no-instructions"]);
  step("initdb");
  await run(postgres, ["--single", "-D", next, "postgres"], "CREATE ROLE reslope LOGIN;\nCREATE DATABASE reslope OWNER reslope;\n");
  renameSync(next, database);
  step("created");
}
writeFileSync(join(library, "hba.conf"), "local reslope reslope peer map=app\n", { mode: 0o600 });
writeFileSync(join(library, "ident.conf"), `app "${userInfo().username}" reslope\n`, { mode: 0o600 });

let quitting = false, db, server, restarts = 0;
function startDatabase() {
  const settings = {
    listen_addresses: "", unix_socket_directories: sockets, unix_socket_permissions: "0700", hba_file: join(library, "hba.conf"), ident_file: join(library, "ident.conf"),
    shared_buffers: "32MB", max_connections: "30", max_wal_size: "128MB", min_wal_size: "32MB", max_parallel_workers: "0", max_worker_processes: "2",
    autovacuum_naptime: "5min", wal_level: "minimal", max_wal_senders: "0", io_method: "sync", log_timezone: "UTC",
    ...JSON.parse(process.env.TRIAL_SETTINGS ?? "{}"),
  };
  db = spawn(join(parts, "server/keeper"), [join(library, "database.lock"), database, postgres, "-D", database, ...Object.entries(settings).flatMap(([name, value]) => ["-c", `${name}=${value}`])], { env, stdio: ["pipe", "pipe", "inherit"] });
  db.stdin.on("error", () => {});
  const own = db, exited = new Promise(done => own.once("exit", (code, signal) => done(code ?? signal)));
  own.exited = exited;
  void exited.then(end => {
    if (quitting) return;
    say({ database: "ended", end });
    if (++restarts > 3) return say({ database: "stopped for good" });
    // The keeper may be the one that died. The next one finds the lock taken, stops the old database and goes on.
    void startDatabase().then(() => say({ database: "ready again" }), () => {});
  });
  return new Promise((ready, failed) => {
    createInterface({ input: own.stdout }).once("line", ready);
    void exited.then(end => failed(new Error("The database ended with " + end)));
  });
}
await startDatabase();
step("database");

function startServer() {
  server = spawn(join(parts, "server/bun"), ["app/local/local-server.mjs"], {
    cwd: join(parts, "server"), stdio: ["pipe", "inherit", "inherit", "pipe"],
    env: { ...env, NODE_ENV: "production", BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", RESLOPE_ARCHIVE_READER: "reader", RESLOPE_DATA_DIR: join(library, "files"), RESLOPE_PUBLIC_URL: process.env.TRIAL_URL ?? "",
      RESLOPE_DATABASE_URL: `postgres://reslope@localhost/reslope?host=${encodeURIComponent(sockets)}` },
  });
  server.stdin.on("error", () => {});
  const own = server;
  own.exited = new Promise(done => own.once("exit", (code, signal) => done(code ?? signal)));
  void own.exited.then(end => {
    if (quitting) return;
    say({ server: "ended", end });
    void startServer().then(opened => say({ server: "ready again", ...opened, pid: server.pid }), () => {});
  });
  return new Promise((ready, failed) => {
    createInterface({ input: own.stdio[3] }).once("line", line => ready(JSON.parse(line)));
    void own.exited.then(end => failed(new Error("The server ended with " + end)));
  });
}
const opened = await startServer();
step("server");
say({ ...opened, first, took, pids: { app: process.pid, keeper: db.pid, server: server.pid } });

process.on("SIGTERM", async () => {
  if (quitting) return;
  quitting = true;
  const start = performance.now(), ends = {};
  server.kill("SIGTERM");
  ends.server = await server.exited;
  ends.serverMs = Math.round(performance.now() - start);
  db.stdin.end();
  ends.database = await db.exited;
  ends.allMs = Math.round(performance.now() - start);
  say({ quit: ends });
  process.exit(0);
});
