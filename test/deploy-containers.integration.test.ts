// Runs the deploy scripts with real containers: RESLOPE_DEPLOY_CONTAINERS=1 bun --bun vitest run test/deploy-containers.integration.test.ts
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const image = "reslope-deploy-test:" + randomUUID().slice(0, 8), password = "p@ss%/w\\o\"rd:&$x";
let root: string;

// The vitest setup chooses SQLite for this process. The scripts must see only what .env says.
const outside = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(RESLOPE|POSTGRES)_/.test(name)));

function run(command: string, args: string[], { input, env }: { input?: string; env?: Record<string, string> } = {}) {
  const result = spawnSync(command, args, { cwd: root, input, encoding: "utf8", env: { ...outside, ...env } });
  return { status: result.status, output: result.stdout + result.stderr };
}
function must(...input: Parameters<typeof run>) {
  const { status, output } = run(...input);
  if (status !== 0) throw new Error(`${input[0]} ${input[1].join(" ")}\n${output}`);
  return output;
}
const script = (name: string, args: string[] = [], env?: Record<string, string>) => must(`scripts/deploy/${name}.sh`, args, { env });
const sql = (query: string) => script("compose", ["exec", "-T", "postgres", "psql", "-U", "reslope", "-d", "reslope", "-AtX", "-v", "ON_ERROR_STOP=1", "-c", query]);
const rows = () => sql("SELECT id, note, md5(content) FROM notes ORDER BY id");
const files = (folder = "data") => Object.fromEntries(readdirSync(path.join(root, folder), { recursive: true, encoding: "utf8" })
  .filter(name => statSync(path.join(root, folder, name)).isFile()).sort()
  .map(name => [name.normalize("NFC"), createHash("sha256").update(readFileSync(path.join(root, folder, name))).digest("hex")]));
const freePort = () => new Promise<number>(resolve => {
  const server = createServer().listen(0, "127.0.0.1", () => {
    const { port } = server.address() as AddressInfo;
    server.close(() => resolve(port));
  });
});

describe.skipIf(process.env.RESLOPE_DEPLOY_CONTAINERS !== "1")("deploy scripts with containers", () => {
  let external: string;

  beforeAll(async () => {
    // The compose files give the containers fixed names, so a deployment on this machine must not be running.
    root = tmpdir();
    if (must("docker", ["ps", "-aq", "--filter", "name=^reslope-"]).trim()) throw new Error("Remove the reslope- containers on this machine first");
    root = mkdtempSync(path.join(tmpdir(), "reslope-deploy-"));
    for (const part of ["scripts/deploy", "compose", "deploy", "config", "apps/web/src", "docker-compose.yml", "package.json"]) cpSync(part, path.join(root, part), { recursive: true });
    must("docker", ["build", "-q", "-t", image, "-"], { input: 'FROM postgres:18-alpine\nENTRYPOINT []\nHEALTHCHECK --interval=1s CMD true\nCMD ["sleep", "infinity"]\n' });
    const port = await freePort();
    external = `postgres://owner:${encodeURIComponent(password)}@127.0.0.1:${port}/external`;
    writeFileSync(path.join(root, ".env"), `RESLOPE_PUBLIC_URL=http://127.0.0.1:4300\nRESLOPE_PORT=${await freePort()}\nPOSTGRES_PORT=${port}\nPOSTGRES_PASSWORD=\n` +
      `RESLOPE_API_IMAGE=${image}\nRESLOPE_WEB_IMAGE=${image}\n`);
  }, 300_000);
  afterAll(() => {
    if (!existsSync(path.join(root, ".env"))) return;
    script("compose", ["down", "--remove-orphans"]);
    // The database files belong to a user of the container.
    must("docker", ["run", "--rm", "-v", `${root}:/work`, image, "rm", "-rf", "/work/pgdata"]);
    run("docker", ["rmi", image]);
    rmSync(root, { recursive: true, force: true });
  }, 120_000);

  it("passes the preflight and starts", () => {
    script("doctor");
    expect(readFileSync(path.join(root, ".env"), "utf8")).toMatch(/^POSTGRES_PASSWORD=[0-9a-f]{32}$/m);
    script("compose", ["up", "-d", "--wait", "postgres", "api", "web"]);
    sql("CREATE TABLE notes(id serial PRIMARY KEY, note text, content bytea)");
    sql("INSERT INTO notes(note, content) SELECT E'tab\\t line\\n \\\\. é' || n, sha512(n::text::bytea) FROM generate_series(1, 5000) n");
    sql("CREATE TABLE versions(id text PRIMARY KEY, site_id text, file_count bigint, byte_size bigint)");
    sql("INSERT INTO versions VALUES ('v1', 'one', 1, 300000)");
    mkdirSync(path.join(root, "data/sites/one/v1"), { recursive: true });
    writeFileSync(path.join(root, "data/sites/one/v1/ü page.html"), Buffer.alloc(300_000, "é"));
  });

  it("brings back every row and file, and leaves both alone when the backup is cut short", () => {
    script("backup");
    const from = path.join("backups", readdirSync(path.join(root, "backups"))[0]), before = [rows(), files()];
    sql("DELETE FROM notes WHERE id > 10");
    writeFileSync(path.join(root, "data/sites/one/newer.html"), "newer");
    const changed = [rows(), files()];

    const mismatch = run("scripts/deploy/restore.sh", [from], { env: { FORCE: "1", POSTGRES_DATA_PATH: "./new-db" } });
    expect(mismatch.status).toBe(1);
    expect(mismatch.output).toContain("POSTGRES_DATA_PATH");
    expect([rows(), files()]).toEqual(changed);

    const dump = path.join(root, from, "db.dump"), complete = readFileSync(dump);
    writeFileSync(dump, complete.subarray(0, -1));
    expect(run("scripts/deploy/restore.sh", [from], { env: { FORCE: "1" } }).status).toBe(1);
    expect([rows(), files()]).toEqual(changed);

    writeFileSync(dump, complete);
    script("restore", [from], { FORCE: "1" });
    expect([rows(), files()]).toEqual(before);
  });

  // Docker Desktop on macOS gives the host network of its virtual machine, where 127.0.0.1 is not this machine.
  it.skipIf(process.platform === "darwin")("does the same with an external database whose password has special characters", () => {
    const before = rows();
    sql(`CREATE ROLE owner LOGIN PASSWORD '${password}'`);
    sql("CREATE DATABASE external OWNER owner");
    const from = path.join("backups", readdirSync(path.join(root, "backups"))[0]), env = { RESLOPE_DATABASE_URL: external, BACKUP_DIR: path.join(root, "second") };
    script("restore", [from], { ...env, FORCE: "1" });
    script("backup", [], env);
    const [second] = readdirSync(path.join(root, "second"));
    sql("DELETE FROM notes");
    script("restore", [path.join("second", second)], { FORCE: "1" });
    expect(rows()).toBe(before);
  });
});
