/** Checks what build.sh has made for this computer: `bun run --cwd apps/desktop postgres` builds it and runs this. */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { after, it } from "node:test";
import { SQL } from "bun";

const out = join(import.meta.dirname, "out"), mac = process.platform === "darwin";
const [archive, ...others] = readdirSync(out).filter(name => name.endsWith(`-${process.platform}-${process.arch}.tar.xz`));
assert.ok(archive && !others.length, "Expected one build for this computer in " + out);
// Not in TMPDIR: the path of a socket has room for about 100 characters.
const temporary = mkdtempSync("/tmp/reslope-postgres-");
after(() => rmSync(temporary, { recursive: true, force: true }));
// The app can lie in a folder with a space, and never where PostgreSQL was built.
const place = join(temporary, "The App");
mkdirSync(place);
execFileSync("tar", ["xf", join(out, archive), "-C", place]);
const folder = join(place, archive.replace(".tar.xz", ""));
const run = (command: string, ...values: string[]) => execFileSync(command, values, { encoding: "utf8" });
const library = mac ? "dylib" : "so", libpq = mac ? "lib/libpq.5.dylib" : "lib/libpq.so.5";
const programs = ["bin/initdb", "bin/postgres", libpq, `lib/postgresql/dict_snowball.${library}`, `lib/postgresql/plpgsql.${library}`];

it("has the sum that is written beside it", () => {
  assert.equal(readFileSync(join(out, archive + ".sha256"), "utf8"), `${new Bun.CryptoHasher("sha256").update(readFileSync(join(out, archive))).digest("hex")}  ${archive}\n`);
});

it("holds only what the app needs, and the licences", () => {
  const files = (readdirSync(folder, { recursive: true }) as string[]).filter(name => statSync(join(folder, name)).isFile());
  assert.deepEqual(files.filter(name => !name.startsWith("share/")).sort(), ["LICENSE.txt", ...programs]);
  // Hundreds of time zones, and the stop words of each language, which PostgreSQL's own list names.
  const shared = files.filter(name => name.startsWith("share/postgresql/")).map(name => name.slice("share/postgresql/".length));
  assert.deepEqual(shared.filter(name => !/^(timezone|timezonesets|tsearch_data)\//.test(name)).sort(), ["errcodes.txt", "extension/plpgsql--1.0.sql", "extension/plpgsql.control",
    "information_schema.sql", "pg_hba.conf.sample", "pg_ident.conf.sample", "postgres.bki", "postgresql.conf.sample", "snowball_create.sql", "sql_features.txt",
    "system_constraints.sql", "system_functions.sql", "system_views.sql"]);
  const stops = [...readFileSync(join(folder, "share/postgresql/snowball_create.sql"), "utf8").matchAll(/StopWords ?= ?(\w+)/gi)].map(([, language]) => `tsearch_data/${language}.stop`);
  assert.ok(stops.length > 10);
  for (const name of [...stops, "timezone/UTC", "timezone/Europe/Berlin", "timezonesets/Default"]) assert.ok(shared.includes(name), name);
  assert.ok(shared.filter(name => name.startsWith("timezone/")).length > 400);
  const size = files.reduce((sum, name) => sum + statSync(join(folder, name)).size, 0);
  assert.ok(size < 20_000_000, `${size} bytes`);
  const licences = readFileSync(join(folder, "LICENSE.txt"), "utf8");
  for (const owner of ["PostgreSQL Global Development Group", "Dr Martin Porter", "Henry Spencer", "Aaron D. Gifford", "Internet Software Consortium", "Todd C. Miller", "Unicode, Inc."]) assert.ok(licences.includes(owner), owner);
});

it("uses nothing but the system's own library, also on older systems", () => {
  for (const name of programs) {
    const file = join(folder, name);
    if (mac) {
      const uses = run("otool", "-L", file).split("\n").slice(1).map(line => line.trim().split(" (")[0]).filter(Boolean);
      assert.deepEqual(uses.filter(used => used !== "/usr/lib/libSystem.B.dylib"), name === "bin/initdb" ? ["@executable_path/../lib/libpq.5.dylib"] : name === libpq ? ["@rpath/libpq.5.dylib"] : [], name);
      assert.match(run("otool", "-l", file), /minos 12\.0\n/);
    } else {
      const dynamic = run("readelf", "-d", file), uses = [...dynamic.matchAll(/\(NEEDED\).*\[(.*)\]/g)].map(([, used]) => used);
      assert.deepEqual(uses.filter(used => !/^(libc|libm|ld-linux-.*)\.so\.\d$/.test(used)), name === "bin/initdb" ? ["libpq.so.5"] : [], name);
      // Without it, initdb would take a libpq of the system, or find none.
      assert.deepEqual([...dynamic.matchAll(/\((?:RUNPATH|RPATH)\).*\[(.*)\]/g)].map(([, path]) => path), name.startsWith("bin/") ? ["$ORIGIN/../lib"] : [], name);
      const newest = Math.max(...[...run("readelf", "-V", file).matchAll(/GLIBC_2\.(\d+)/g)].map(([, minor]) => Number(minor)));
      assert.ok(newest <= 34, `${name} needs glibc 2.${newest}`);
    }
  }
});

it("makes a database, answers on its socket only, and stops", async () => {
  const data = join(place, "data"), sockets = join(temporary, "s"), { username } = userInfo();
  mkdirSync(sockets);
  chmodSync(sockets, 0o700);
  const env = { PATH: "/usr/bin:/bin" };
  execFileSync(join(folder, "bin/initdb"), ["-D", data, "-U", username, "--auth=peer", "--encoding=UTF8", "--locale-provider=builtin", "--locale=C.UTF-8"], { env });
  const server = spawn(join(folder, "bin/postgres"), ["-D", data, "-k", sockets, "-c", "listen_addresses="], { env, stdio: ["ignore", "ignore", "pipe"] });
  let said = "";
  server.stderr.on("data", text => { said += text; });
  const ended = once(server, "exit");
  try {
    for (const end = Date.now() + 20_000; !said.includes("ready to accept connections"); await Bun.sleep(50)) assert.ok(server.exitCode === null && Date.now() < end, said);
    const sql = new SQL(`postgres://${encodeURIComponent(username)}@localhost/postgres?host=${encodeURIComponent(sockets)}`, { max: 1 });
    // PL/pgSQL, the stemming of a language and the time zones are in files of their own.
    await sql.unsafe("create function twice(n int) returns int language plpgsql as 'begin return n * 2; end'");
    const [row] = await sql.unsafe(`select twice(21), to_tsvector('english', 'running')::text as word, (timestamptz '2026-07-01 12:00Z' at time zone 'Europe/Berlin')::text as berlin,
      current_setting('data_checksums') as checksums, current_setting('server_version') as version, inet_server_port() as port, (select datlocale from pg_database where datname = 'postgres') as locale`);
    assert.deepEqual({ ...row }, { twice: 42, word: "'run':1", berlin: "2026-07-01 14:00:00", checksums: "on", version: archive.split("-")[1], port: null, locale: "C.UTF-8" });
    await sql.close();
    assert.doesNotMatch(said, /listening on IP/);
  } finally {
    // "Fast": ends the connections and writes everything.
    server.kill("SIGINT");
  }
  assert.deepEqual(await ended, [0, null], said);
  assert.ok(!existsSync(join(data, "postmaster.pid")));
});
