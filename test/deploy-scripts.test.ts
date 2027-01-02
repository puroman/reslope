import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// Records its arguments and the password it was given, and plays pg_dump and pg_restore on one file, $STATE/database.
const DOCKER = `#!/bin/bash
echo "$*" >> "$STATE/arguments"
case "$*" in
  *"stop api web") if [ -f "$STATE/term-on-stop" ]; then kill -TERM "$PPID"; fi ;;
  *"ps -q postgres") echo running-postgres ;;
  "inspect "*running-postgres) [ ! -f "$STATE/no-mount" ] || exit 1; echo "$STATE/../pgdata" ;;
  *pg_dump*) echo "\${PGPASSWORD:-}" > "$STATE/password"; cat "$STATE/database"
    if [ -f "$STATE/remove-after-dump" ]; then
      : > "$STATE/database"
      rm "$STATE/../data/sites/one/v1/page.html"
    fi ;;
  *"pg_restore --version") cat > /dev/null ;;
  *"--table=versions"*) [ ! -f "$STATE/count-error" ] || exit 2; sed -n '/^COPY/,$p' ;;
  *"pg_restore -f /dev/null") grep -q complete ;;
  *pg_restore*)
    [ ! -f "$STATE/refuse" ] || exit 1
    cat > "$STATE/database"
    [ ! -f "$STATE/lost-reply" ] || exit 1
    if [ -f "$STATE/term" ]; then kill -TERM "$PPID"; fi ;;
  "compose version"*) echo 5.0.0 ;;
esac
`;
const DUMP = "COPY public.versions (id, site_id, entry, file_count, byte_size) FROM stdin;\nv1\tone\tpage.html\t1\t5\n\\.\ncomplete\n";

let root: string;
const at = (...parts: string[]) => path.join(root, ...parts);
const env = (text: string) => writeFileSync(at(".env"), text);
const read = (file: string) => readFileSync(at(file), "utf8");
const calls = () => existsSync(at("state/arguments")) ? read("state/arguments") : "";

function run(command: string, variables: Record<string, string> = {}, input = "") {
  const result = spawnSync("bash", ["-c", command], {
    cwd: root, input, encoding: "utf8", env: { PATH: `${at("bin")}:${process.env.PATH}`, STATE: at("state"), NODE_ENV: "test", ...variables },
  });
  return { status: result.status, output: result.stdout + result.stderr };
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "reslope-deploy-"));
  for (const part of ["scripts/deploy", "compose", ".env.example", "Makefile", "config", "apps/web/src", "package.json"]) cpSync(part, at(part), { recursive: true });
  for (const folder of ["bin", "state", "pgdata", "data/sites/one/v1"]) mkdirSync(at(folder), { recursive: true });
  writeFileSync(at("bin/docker"), DOCKER);
  chmodSync(at("bin/docker"), 0o755);
  writeFileSync(at("state/database"), DUMP);
  writeFileSync(at("data/sites/one/v1/page.html"), "saved");
  env("RESLOPE_PUBLIC_URL=https://artifacts.test\nPOSTGRES_PASSWORD=bundled\n");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("settings", () => {
  it.each<[string, string, Record<string, string>?]>([
    ["A=1\nA=2", "2"], ["A=pa$$ss", "pa$ss"], ["A='pa$$ss' # note", "pa$$ss"], ['A="a # b" # note', "a # b"], ['A="say \\"hi\\""', 'say "hi"'],
    ["A=a#b", "a#b"], ["A= a b  # note", "a b"], ["  A=a=b\r", "a=b"], ["#A=1", "unset"], ["A=1", "shell", { A: "shell" }],
  ])("reads %j as compose does", (text, value, variables = {}) => {
    env(text);
    expect(run('. scripts/deploy/lib.sh; load_env; printf %s "${A-unset}"', variables).output).toBe(value);
  });

  it.each(["me@db.test/app?password=first-secret&sslmode=require&password=last-secret",
    "me:first-secret@db.test/app?password=last-secret"])("refuses duplicate passwords in %s without printing them", address => {
    env(`RESLOPE_DATABASE_URL=postgres://${address}\n`);
    for (const script of ["doctor", "backup"]) {
      const { status, output } = run(`scripts/deploy/${script}.sh`);
      expect(output + calls()).not.toContain("-secret");
      expect(status).toBe(1);
    }
    expect(calls()).not.toContain("pg_dump");
  });

  it("takes the values of the API file over those of .env", () => {
    env("RESLOPE_API_ENV_FILE=./api.env\nRESLOPE_S3_BUCKET=one\n");
    writeFileSync(at("api.env"), "RESLOPE_S3_BUCKET=two\n");
    expect(run('. scripts/deploy/lib.sh; load_deploy_env; echo "$RESLOPE_S3_BUCKET"').output).toBe("two\n");
  });

  it.each([
    ["postgres://me:p%40ss%25%2Fw%5Co@db.test/app?sslmode=require", "postgres://me@db.test/app?sslmode=require"],
    ["postgres://me@db.test/app?password=p%40ss%25%2Fw%5Co&sslmode=require", "postgres://me@db.test/app?sslmode=require"],
  ])("passes the password in %s in the environment and not as an argument", (url, shown) => {
    env(`RESLOPE_DATABASE_URL=${url}\n`);
    expect(run("scripts/deploy/backup.sh").status).toBe(0);
    expect(calls()).toContain(`-e PGPASSWORD postgres:18-alpine pg_dump -Fc --no-owner -d ${shown}\n`);
    expect(calls()).not.toContain("ss%25");
    expect(read("state/password")).toBe("p@ss%/w\\o\n");
  });
});

describe("card pictures", () => {
  const files = (variables = {}) => run(". scripts/deploy/lib.sh; load_deploy_env; compose_files", variables).output;
  const memory = (swaps: string, variables = {}) => {
    writeFileSync(at("swaps"), swaps);
    return run(". scripts/deploy/lib.sh; load_deploy_env; pictures_memory", { SWAPS_FILE: at("swaps"), ...variables }).output.trim();
  };

  it("are on in the example settings, without Office conversion", () => {
    env(read(".env.example"));
    expect(files()).toContain("compose/pictures.yml");
    expect(files()).not.toContain("compose/gotenberg.yml");
  });

  it.each([["on", "compose/gotenberg.yml"], ["pictures", "compose/pictures.yml"]])("start %s once", (value, file) => {
    env(`RESLOPE_WITH_GOTENBERG=${value}\n`);
    expect(files().match(/compose\/(gotenberg|pictures)\.yml/g)).toEqual([file]);
    expect(files({ RESLOPE_GOTENBERG_URL: "http://convert.test" })).not.toContain(file);
  });

  it.each(["", "RESLOPE_WITH_GOTENBERG=off\n"])("stay off for an existing .env with %j", text => {
    env(text);
    expect(files()).not.toMatch(/gotenberg|pictures/);
  });

  it("get more memory on a server without swap", () => {
    env("");
    const header = "Filename\tType\tSize\tUsed\tPriority\n";
    expect(memory(header + "/swapfile file 4194300 0 -2\n")).toBe("100m");
    expect(memory(header)).toBe("400m");
    expect(memory(header, { RESLOPE_PICTURES_MEMORY: "250m" })).toBe("250m");
  });
});

describe("doctor.sh", () => {
  const doctor = () => run("scripts/deploy/doctor.sh");

  it("checks the look without installed workspace dependencies", () => {
    cpSync("packages/contracts/src", at("packages/contracts/src"), { recursive: true });
    const settings = read(".env") + 'RESLOPE_INSTANCE_COLOR="#1e3a8a"\nRESLOPE_INSTANCE_THEME=warm\n';
    env(settings + 'RESLOPE_INSTANCE_MARK="M2 2H22L12 22Z"\n');
    expect(doctor()).toMatchObject({ status: 0 });
    env(settings + 'RESLOPE_INSTANCE_MARK="M1"\n');
    expect(doctor()).toMatchObject({ status: 1, output: expect.stringContaining("RESLOPE_INSTANCE_MARK") });
  });

  it("accepts a complete .env and checks the gateway", () => {
    expect(doctor()).toMatchObject({ status: 0 });
    expect(calls()).toContain("gateway caddy validate");
  });

  it("names the line of a mistake without showing its value", () => {
    env("export RESLOPE_PUBLISH_API_TOKEN=secret-1\nPOSTGRES_PASSWORD=#secret-2\nRESLOPE_OIDC_CLIENT_SECRET=secret-3$x\n" +
      "RESLOPE_DATABASE_URL=postgres://me@db.test/app?password=secret-4\nRESLOPE_PUBLIC_URL=https://me:secret-5@artifacts.test\nRESLOPE_GOTENBERG_URL=http://me:secret-6@convert.test\n");
    const { status, output } = doctor();
    expect(status).toBe(1);
    expect(output).not.toContain("secret-");
    for (const line of ["See line 1.", "See line 2.", "See line 3."]) expect(output).toContain(line);
  });

  it("makes .env private before saving a password", () => {
    env("POSTGRES_PASSWORD=\n");
    chmodSync(at(".env"), 0o644);
    expect(doctor().status).toBe(0);
    expect(statSync(at(".env")).mode & 0o777).toBe(0o600);
  });

  it("saves a new database password without passing it to another program", () => {
    writeFileSync(at("bin/sed"), `#!/bin/bash\necho "$*" >> "$STATE/arguments"\nPATH="\${PATH#*:}" exec sed "$@"\n`);
    chmodSync(at("bin/sed"), 0o755);
    env("POSTGRES_PASSWORD=\nRESLOPE_PORT=4300");
    const { output } = doctor();
    const [, password] = /^POSTGRES_PASSWORD=([0-9a-f]{32})\nRESLOPE_PORT=4300\n$/.exec(read(".env"))!;
    expect(output + calls()).not.toContain(password);
  });

  it.each(["RESLOPE_MAX_BYTES=50MB", "RESLOPE_PACKAGE_UPLOAD_CONCURRENCY=17", "RESLOPE_DB_POOL_SIZE=03", "RESLOPE_BASE_PATH=/api", "RESLOPE_DB_DRIVER=sqlite",
    "RESLOPE_STORAGE_DRIVER=s3", "RESLOPE_WITH_GOTENBERG=yes", "RESLOPE_PICTURES_MEMORY=100", "RESLOPE_PICTURES_MEMORY=2g", "RESLOPE_CREATE_POLICY=login", "RESLOPE_VIEW_RETENTION_DAYS=6", "RESLOPE_WITH_CADDY=on", "RESLOPE_LINEAR_CLIENT_ID=x"])("refuses %s", line => {
    env(read(".env") + line + "\n");
    expect(doctor().status).toBe(1);
  });
});

describe("sites", () => {
  const on = "RESLOPE_PUBLIC_URL=https://app.test\nPOSTGRES_PASSWORD=bundled\nRESLOPE_SITES=on\nRESLOPE_DOMAIN=app.test\nRESLOPE_INTERNAL_TOKEN=one\nRESLOPE_SITES_ASK_TOKEN=two\n";
  const files = () => run(". scripts/deploy/lib.sh; load_deploy_env; compose_files").output.trim();

  it("change nothing while they are off", () => {
    expect(files()).not.toContain("sites");
    expect(run("scripts/deploy/compose.sh up -d").status).toBe(0);
    expect(existsSync(at("deploy/generated"))).toBe(false);
  });

  it("start the web servers in front again when a setting of their configuration changes", () => {
    const names = new Set([...read("scripts/deploy/sites-config.sh").matchAll(/\$\{(RESLOPE_[A-Z_]+):?-/g)].map(([, name]) => name));
    expect(names).toContain("RESLOPE_REDIRECT_HOSTS");
    for (const file of ["compose/sites.yml", "compose/sites-caddy.yml"]) {
      const settings = /SITES_SETTINGS: "(.*)"/.exec(read(file))?.[1];
      for (const name of names) expect(settings, file).toContain(`\${${name}:-}`);
    }
  });

  it("write the proxy configuration at a start, with each optional domain only when it is set", () => {
    env(on + "RESLOPE_WITH_CADDY=on\n");
    expect(files()).toBe("docker-compose.yml compose/postgres.yml compose/caddy.yml compose/sites.yml compose/sites-caddy.yml");
    expect(run("scripts/deploy/compose.sh ps").status).toBe(0);
    expect(existsSync(at("deploy/generated"))).toBe(false);
    expect(run("scripts/deploy/compose.sh up -d").status).toBe(0);
    for (const file of ["Caddyfile", "Gatewayfile"]) expect(read(`deploy/generated/${file}`)).toContain("app.test");
    expect(read("deploy/generated/Caddyfile")).toMatch(/\nhttps:\/\/ \{\n\ttls \{\n\t\ton_demand\n\t\}/);
    for (const text of ["dns ", "*.", "issuer", "previews.caddy"]) expect(read("deploy/generated/Caddyfile")).not.toContain(text);
    expect(read("deploy/generated/Gatewayfile")).not.toContain("*.");

    env(on + "RESLOPE_WITH_CADDY=on\nRESLOPE_PUBLIC_SHARE_DOMAIN=shares.test\nRESLOPE_SITES_PREVIEW_DOMAIN=preview.test\nRESLOPE_DNS_PROVIDER=cloudflare\nRESLOPE_DNS_API_TOKEN=dns-secret\nRESLOPE_SITES_PREISSUE=a.site.test, b.site.test\n");
    expect(run("scripts/deploy/compose.sh up -d").status).toBe(0);
    const made = read("deploy/generated/Caddyfile");
    for (const text of ["*.shares.test, shares.test {", "*.preview.test {", "a.site.test, b.site.test {", "dns cloudflare {env.RESLOPE_DNS_API_TOKEN}"]) expect(made).toContain(text);
    expect(made).not.toContain("dns-secret");

    env(on + "RESLOPE_WITH_CADDY=on\nRESLOPE_CLOUD=on\nRESLOPE_CLOUD_DOMAIN=cloud.test\nRESLOPE_SITES_DEFAULT_DOMAIN=pages.test\nRESLOPE_DNS_PROVIDER=cloudflare\nRESLOPE_DNS_API_TOKEN=dns-secret\n");
    expect(run("scripts/deploy/compose.sh up -d").status).toBe(0);
    for (const text of ["*.cloud.test {", "*.pages.test {"]) expect(read("deploy/generated/Caddyfile")).toContain(text);
    expect(read("deploy/generated/Gatewayfile")).toContain("@workspaces host *.cloud.test");
  });

  it("keep the site blocks that only this server has", () => {
    const own = "old.test {\n\tredir https://new.test{uri} 302\n}\n";
    env(on + "RESLOPE_WITH_CADDY=on\n");
    mkdirSync(at("deploy"), { recursive: true });
    writeFileSync(at("deploy/extra.caddy"), own);
    expect(run("scripts/deploy/compose.sh up -d").status).toBe(0);
    expect(read("deploy/generated/Caddyfile").endsWith("}\n\n" + own)).toBe(true);
    expect(read("deploy/generated/Gatewayfile")).not.toContain("old.test");
  });

  it.each(["RESLOPE_PUBLIC_SHARE_DOMAIN=shares.test", "RESLOPE_CLOUD=on", "RESLOPE_SITES_PREISSUE=a.test {", "RESLOPE_REDIRECT_HOSTS=https://old.test", "RESLOPE_SITES_TLS=off", "RESLOPE_SITES_ASK_TOKEN=a b", "RESLOPE_SITES_ASK_TOKEN=one"])("are refused with %s", line => {
    env(on + line + "\n");
    expect(run("scripts/deploy/doctor.sh").status).toBe(1);
    expect(run("scripts/deploy/compose.sh down").status).toBe(0);
  });
});

describe("backup and restore", () => {
  const backup = () => {
    expect(run("scripts/deploy/backup.sh").status).toBe(0);
    return path.join("backups", readdirSync(at("backups"))[0]);
  };
  const withoutChecksums = (from: string) => read(path.join(from, "manifest.txt")).split("\n")
    .filter(line => /^(created|metadata|files|public_url|git)=/.test(line)).join("\n") + "\n";
  const change = () => {
    writeFileSync(at("state/database"), "newer");
    writeFileSync(at("data/sites/one/v1/page.html"), "newer");
    rmSync(at("state/arguments"), { force: true });
  };
  const restore = (from: string, variables: Record<string, string> = { FORCE: "1" }, input = "") => run(`scripts/deploy/restore.sh ${from}`, variables, input);
  const expectUnchanged = () => {
    expect([read("state/database"), read("data/sites/one/v1/page.html")]).toEqual(["newer", "newer"]);
    expect(readdirSync(root).filter(name => name.startsWith("data"))).toEqual(["data"]);
  };

  it.each(["backup", "restore"])("explains recovery from a stale lock during %s without removing it", script => {
    const from = script === "restore" ? backup() : "";
    change();
    mkdirSync(at(".restore-lock"));
    const { status, output } = script === "restore" ? restore(from) : run("scripts/deploy/backup.sh");
    expect(status).not.toBe(0);
    expect(output).toContain("rmdir .restore-lock");
    expect(calls()).not.toMatch(/stop api|pg_dump|--clean/);
    expect(existsSync(at(".restore-lock"))).toBe(true);
    expectUnchanged();
  });

  it.each(["missing directory", "empty mount", "purge after dump", "uninitialized database"])("does not finish a backup with %s", fault => {
    if (fault === "missing directory") rmSync(at("data"), { recursive: true });
    if (fault === "empty mount") rmSync(at("data/sites"), { recursive: true });
    if (fault === "purge after dump") writeFileSync(at("state/remove-after-dump"), "");
    if (fault === "uninitialized database") writeFileSync(at("state/database"), "complete\n");
    const { status, output } = run("scripts/deploy/backup.sh");
    expect(status).not.toBe(0);
    expect(output).not.toContain("Backup complete");
    expect(output).toContain("run make backup again");
    expect(existsSync(at("backups", readdirSync(at("backups"))[0], "manifest.txt"))).toBe(false);
  });

  it.each(["truncated", "valid but missing a document"])("warns at backup and before restore when a snapshot is %s", fault => {
    const key = (site: string) => `sites/${site}/_data/1-live.sqlite`;
    const sites = ["damaged", "wrong-size", "healthy"];
    for (const site of sites) mkdirSync(at("data", "sites", site, "_data"), { recursive: true });
    const snapshot = at("data", key("damaged"));
    const db = new DatabaseSync(snapshot);
    db.exec("CREATE TABLE docs(body TEXT); INSERT INTO docs VALUES ('private document')");
    db.close();
    const good = readFileSync(snapshot), hash = createHash("sha256").update(good).digest("hex");
    for (const site of ["wrong-size", "healthy"]) writeFileSync(at("data", key(site)), good);
    const rows = sites.map(site => `${key(site)}\t${hash}\t${site === "wrong-size" ? good.length - 1 : good.length}`);
    writeFileSync(at("state/database"), DUMP + `COPY public.site_data (object_key, sha256, byte_size) FROM stdin;\n${rows.join("\n")}\n\\.\n`);

    if (fault === "truncated") writeFileSync(snapshot, "");
    else {
      const replacement = new DatabaseSync(snapshot);
      replacement.exec("DELETE FROM docs");
      replacement.close();
      expect(statSync(snapshot).size).toBe(good.length);
    }
    const saved = run("scripts/deploy/backup.sh");
    expect(saved.status, saved.output).toBe(0);
    change();
    writeFileSync(snapshot, good);
    const from = readdirSync(at("backups"))[0];
    const restored = run(`scripts/deploy/restore.sh backups/${from} 2>&1`, {}, "yes\n");
    expect(restored.status, restored.output).toBe(0);
    const previous = readdirSync(root).find(name => name.startsWith("data.before-restore-"))!;
    expect(readFileSync(at(previous, key("damaged")))).toEqual(good);
    if (fault === "truncated") expect(statSync(snapshot).size).toBe(0);
    else {
      const restoredDb = new DatabaseSync(snapshot, { readOnly: true });
      try { expect(restoredDb.prepare("SELECT body FROM docs").all()).toEqual([]); }
      finally { restoredDb.close(); }
    }
    const confirmation = restored.output.indexOf("This replaces");
    expect(confirmation).toBeGreaterThan(0);
    const beforePrompt = restored.output.slice(0, confirmation);
    for (const output of [saved.output, beforePrompt]) {
      expect(output).toContain(key("damaged"));
      expect(output).toContain(key("wrong-size"));
      expect(output).not.toContain(key("healthy"));
      expect(output).toContain("An older backup may still have a good copy");
      expect(output).not.toContain("private document");
    }
    expect(beforePrompt).toContain(at(previous));
  });

  const emptyArchive = (from: string) => {
    mkdirSync(at("empty"));
    expect(run(`tar -C empty -czf ${from}/files.tar.gz .`).status).toBe(0);
  };

  it("refuses a dump without a versions table before replacing live files", () => {
    const from = backup();
    writeFileSync(at(from, "manifest.txt"), withoutChecksums(from));
    writeFileSync(at(from, "db.dump"), "complete\n");
    emptyArchive(from);
    change();
    expect(restore(from).status).toBe(1);
    expectUnchanged();
    expect(calls()).not.toContain("stop api web");
  });

  it.each(["db.dump", "files.tar.gz"])("uses the verified bytes if %s changes at the prompt", async file => {
    const from = backup();
    change();
    const child = spawn("scripts/deploy/restore.sh", [from], {
      cwd: root, env: { PATH: `${at("bin")}:${process.env.PATH}`, STATE: at("state") },
    });
    const exit = once(child, "exit");
    let output = "";
    for await (const chunk of child.stdout) {
      output += chunk;
      if (!child.stdin.writableEnded && output.includes("This replaces")) {
        if (file === "db.dump") writeFileSync(at(from, file), DUMP.replace("v1", "v2"));
        else emptyArchive(from);
        child.stdin.end("yes\n");
      }
    }
    expect((await exit)[0], output).toBe(0);
    expect([read("state/database"), read("data/sites/one/v1/page.html")]).toEqual([DUMP, "saved"]);
  });

  it.each(["term", "term after first move", "rename"])("leaves the app stopped with a working recovery command after commit on %s", fault => {
    const from = backup();
    change();
    if (fault === "term") writeFileSync(at("state/term"), "");
    else {
      writeFileSync(at("bin/mv"), fault === "term after first move"
        ? '#!/bin/bash\n/bin/mv "$@" || exit 1\nif [ "$1" = "$PWD/data" ]; then kill -TERM "$PPID"; fi\n'
        : '#!/bin/bash\nif [ "${!#}" = "$PWD/data" ]; then exit 1; fi\nexec /bin/mv "$@"\n');
      chmodSync(at("bin/mv"), 0o755);
      writeFileSync(at("bin/sudo"), "#!/bin/bash\nexit 1\n");
      chmodSync(at("bin/sudo"), 0o755);
    }
    const { status, output } = restore(from);
    expect(status).not.toBe(0);
    expect(read("state/database")).toBe(DUMP);
    expect(calls()).not.toContain("up -d");
    expect(output).not.toMatch(/as they were|nothing (was )?changed/i);
    rmSync(at("bin/mv"), { force: true });
    rmSync(at("state/term"), { force: true });
    const command = output.match(/^  ([^ ].+)$/m)?.[1];
    expect(command, output).toBeTruthy();
    expect(run(command!).status).toBe(0);
    expect(read("data/sites/one/v1/page.html")).toBe("saved");
    expect(calls()).toContain("up -d");
  });

  it.each(["empty", "last", "all", "archive"])("refuses an incomplete manifest or archive (%s)", fault => {
    const from = backup(), file = at(from, "manifest.txt");
    if (fault === "empty" || fault === "archive") rmSync(at(from, "files.tar.gz"));
    if (fault === "last") emptyArchive(from);
    const manifest = read(path.join(from, "manifest.txt"));
    writeFileSync(file, fault === "empty" ? "" : manifest.replace(fault === "all" ? /^sha256:.*\n/gm : /^sha256:files.*\n/m, ""));
    change();
    expect(restore(from).status).toBe(1);
    expectUnchanged();
    expect(calls()).toBe("");
  });

  it("refuses undeclared files in the backup folder", () => {
    const from = backup();
    writeFileSync(at(from, "second.dump"), DUMP);
    change();
    const result = restore(from);
    expect(result.status).toBe(1);
    expect(result.output).toContain("second.dump");
    expectUnchanged();
    expect(calls()).toBe("");
  });

  it("ignores .DS_Store in the backup folder", () => {
    const from = backup();
    writeFileSync(at(from, ".DS_Store"), "metadata");
    change();
    expect(restore(from).status).toBe(0);
    expect(read("data/sites/one/v1/page.html")).toBe("saved");
  });

  it("refuses a legacy backup without files when the version check fails", () => {
    const from = backup();
    writeFileSync(at(from, "manifest.txt"), withoutChecksums(from));
    rmSync(at(from, "files.tar.gz"));
    writeFileSync(at("state/count-error"), "");
    change();
    expect(restore(from).status).toBe(1);
    expectUnchanged();
    expect(calls()).not.toContain("stop api web");
  });

  it.each(["success", "refusal"])("keeps separate copies on a same-second retry with %s", outcome => {
    const from = backup();
    writeFileSync(at("bin/date"), "#!/bin/bash\necho 20260101-120000\n");
    chmodSync(at("bin/date"), 0o755);
    change();
    expect(restore(from).status).toBe(0);
    writeFileSync(at("data/sites/one/v1/page.html"), "newest");
    if (outcome === "refusal") {
      writeFileSync(at("state/refuse"), "");
      expect(restore(from).status).toBe(1);
      expect(readdirSync(at("data"))).toEqual(["sites"]);
      expect(read("data/sites/one/v1/page.html")).toBe("newest");
      return;
    }
    mkdirSync(at("data.restoring-20260101-120000"));
    writeFileSync(at("data.restoring-20260101-120000/other"), "stale");
    expect(restore(from).status).toBe(0);
    expect(readdirSync(at("data"))).toEqual(["sites"]);
    expect(read("data/sites/one/v1/page.html")).toBe("saved");
    const kept = readdirSync(root).filter(name => name.startsWith("data.before-restore-"));
    expect(kept).toHaveLength(2);
    expect(kept.map(dir => read(`${dir}/sites/one/v1/page.html`)).sort()).toEqual(["newer", "newest"]);
  });

  it("saves only the S3 host and restores without exposing the endpoint", () => {
    env("RESLOPE_S3_BUCKET=objects\nRESLOPE_S3_ENDPOINT=https://me:secret@store.test:9000/files?token=secret\nRESLOPE_S3_ACCESS_KEY_ID=id\nRESLOPE_S3_SECRET_ACCESS_KEY=key\n");
    const from = backup(), manifest = read(path.join(from, "manifest.txt"));
    expect(manifest).toContain("files=s3:objects@store.test:9000\n");
    expect(manifest + run("scripts/deploy/doctor.sh").output).not.toContain("secret");
    change();
    const { status, output } = restore(from);
    expect(output).not.toContain("secret");
    expect(status).toBe(0);
    expect(read("state/database")).toBe(DUMP);
  });

  it.each(["changed", "unknown"])("refuses a %s PostgreSQL mount before stopping the app", fault => {
    const from = backup();
    change();
    if (fault === "changed") {
      mkdirSync(at("new-db"));
      env(read(".env") + "POSTGRES_DATA_PATH=./new-db\n");
    } else writeFileSync(at("state/no-mount"), "");
    const { status, output } = restore(from);
    expect(status).toBe(1);
    expect(output).toContain("POSTGRES_DATA_PATH");
    expect(calls()).not.toContain("stop api web");
    expect(calls()).not.toContain("--clean");
    expectUnchanged();
  });

  it("refuses an S3 backup on a local installation before stopping", () => {
    env("RESLOPE_S3_BUCKET=objects\nRESLOPE_S3_ENDPOINT=https://store.test\n");
    const from = backup();
    change();
    env("POSTGRES_PASSWORD=bundled\n");
    expect(restore(from).status).toBe(1);
    expectUnchanged();
    expect(calls()).toBe("");
  });

  it("refuses a local backup on an S3 installation before stopping", () => {
    const from = backup();
    change();
    expect(restore(from, { FORCE: "1", RESLOPE_S3_BUCKET: "objects" }).status).toBe(1);
    expectUnchanged();
    expect(calls()).toBe("");
  });

  it("passes a backup path with spaces and an apostrophe through make", () => {
    renameSync(at(backup()), at("backups/last week's copy"));
    change();
    const { status, stdout, stderr } = spawnSync("make", ["restore", "FROM=backups/last week's copy", "FORCE=1"], {
      cwd: root, encoding: "utf8", env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(RESLOPE|POSTGRES)_/.test(name))),
        PATH: `${at("bin")}:${process.env.PATH}`, STATE: at("state"),
      },
    });
    expect(status, stdout + stderr).toBe(0);
    expect(read("data/sites/one/v1/page.html")).toBe("saved");
  });

  it("restores with a trailing slash on the data path", () => {
    const from = backup();
    change();
    expect(restore(from, { FORCE: "1", RESLOPE_DATA_PATH: "./data/" }).status).toBe(0);
    expect(read("data/sites/one/v1/page.html")).toBe("saved");
  });

  it("rejects a non-directory data path before stopping", () => {
    const from = backup();
    change();
    expect(restore(from, { FORCE: "1", RESLOPE_DATA_PATH: "./data/sites/one/v1/page.html" }).status).toBe(1);
    expectUnchanged();
    expect(calls()).not.toContain("stop api web");
  });

  it("restores the database and the files, and keeps the files that were there", () => {
    mkdirSync(at("data/builds"));
    const from = backup();
    expect(readdirSync(at(from)).sort()).toEqual(["db.dump", "files.tar.gz", "manifest.txt"]);
    change();
    expect(restore(from)).toMatchObject({ status: 0 });
    expect([read("state/database"), read("data/sites/one/v1/page.html")]).toEqual([DUMP, "saved"]);
    expect(existsSync(at("data/builds"))).toBe(false);
    const [kept] = readdirSync(root).filter(name => name.startsWith("data.before-restore-"));
    expect(read(`${kept}/sites/one/v1/page.html`)).toBe("newer");
  });

  it("makes a backup that only its owner can read", () => {
    const from = backup();
    expect(["", ...readdirSync(at(from))].map(file => (statSync(at(from, file)).mode & 0o777).toString(8))).toEqual(["700", "600", "600", "600"]);
  });

  it("checks an earlier backup with checksums and no archive declaration", () => {
    const from = backup(), file = path.join(from, "manifest.txt");
    writeFileSync(at(file), read(file).replace(/^archive=.*\n/, ""));
    change();
    expect(restore(from).status).toBe(0);
    expect(read("data/sites/one/v1/page.html")).toBe("saved");
  });

  it("refuses to reuse an existing destination", () => {
    const from = backup();
    change();
    mkdirSync(at("data.before-restore-fixed"));
    writeFileSync(at("bin/mktemp"), '#!/bin/bash\nfolder="${2%XXXXXXXX}fixed"\nmkdir "$folder" && echo "$folder"\n');
    chmodSync(at("bin/mktemp"), 0o755);
    expect(restore(from).status).toBe(1);
    expect(calls()).not.toContain("stop api web");
    expect(readdirSync(at("data.before-restore-fixed"))).toEqual([]);
    expect(read("data/sites/one/v1/page.html")).toBe("newer");
  });

  it("restores a backup without checksums, with a warning", () => {
    const from = backup();
    writeFileSync(at(from, "manifest.txt"), withoutChecksums(from));
    change();
    const { status, output } = restore(from);
    expect(status).toBe(0);
    expect(output).toContain("no checksums");
    expect(read("state/database")).toBe(DUMP);
  });

  it.each([["db.dump", DUMP + "\n"], ["files.tar.gz", null]])("refuses a changed or missing %s before it runs anything", (file, content) => {
    const from = backup();
    rmSync(at(from, file));
    if (content !== null) writeFileSync(at(from, file), content);
    change();
    expect(restore(from).status).toBe(1);
    expectUnchanged();
    expect(calls()).toBe("");
  });

  it.each([
    ["a damaged database", "db.dump", "COPY versions"], ["damaged files", "files.tar.gz", "broken"],
    ["missing files", "files.tar.gz", null], ["an unfinished backup", "manifest.txt", null], ["no database", "db.dump", null],
  ])("refuses %s without checksums before it stops the app", (_, file, content) => {
    const from = backup();
    writeFileSync(at(from, "manifest.txt"), withoutChecksums(from));
    rmSync(at(from, file));
    if (content !== null) writeFileSync(at(from, file), content);
    change();
    expect(restore(from).status).toBe(1);
    expectUnchanged();
    expect(calls()).not.toContain("stop api web");
  });

  it.each(["term-on-stop", "lost-reply"])("prints a working retry after %s", fault => {
    const from = backup();
    change();
    writeFileSync(at("state", fault), "");
    const { status, output } = restore(from);
    expect(status).not.toBe(0);
    expect(calls()).not.toContain("up -d");
    expect(output).not.toMatch(/as they were|nothing (was )?changed/i);
    expect(read("state/database")).toBe(fault === "lost-reply" ? DUMP : "newer");
    expect(read("data/sites/one/v1/page.html")).toBe("newer");
    rmSync(at("state", fault));
    const retry = output.match(/^  ([^ ].+)$/m)?.[1];
    expect(retry, output).toBeTruthy();
    expect(run(retry!, {}, "yes\n").status).toBe(0);
    expect([read("state/database"), read("data/sites/one/v1/page.html")]).toEqual([DUMP, "saved"]);
    expect(calls()).toContain("up -d");
  });

  it("keeps the files and leaves the app stopped when the commit is unconfirmed", () => {
    const from = backup();
    change();
    writeFileSync(at("state/refuse"), "");
    const { status, output } = restore(from);
    expect(status).toBe(1);
    expect(output).toContain("restore into an empty database");
    expectUnchanged();
    expect(calls()).not.toContain("up -d");
    expect(output).toContain("FORCE=0");
  });

  it("restores after the answer yes", () => {
    const from = backup();
    change();
    expect(restore(from, {}, "yes\n").status).toBe(0);
    expect(read("state/database")).toBe(DUMP);
  });

  it.each([["no\n", 0], ["Yes\n", 0], ["", 1]])("changes nothing after the answer %j", (answer, status) => {
    const from = backup();
    change();
    expect(restore(from, { FORCE: "yes" }, answer).status).toBe(status);
    expectUnchanged();
  });
});
