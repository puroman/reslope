/**
 * Runs the commands of docs/CLI-ADMIN.md, as they stand there and in that order, against an empty server. Called by test/cli-server.integration.test.ts.
 * The comment beside a command is checked too, and one that cannot be read fails:
 *   exit 6                       at the start; otherwise 0
 *   "changed": true              every field with this name in the answer has this value
 *   "member.role": "admin"       the field at this path
 *   "role": "admin" for WHOM     the field of the row that has this ID or address
 *   "effects"                    the answer has it, and it is not empty
 *   SLUG is .slug                a value for later commands
 *   prints LINK_ID               the output is this value and nothing else
 */
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "vitest";
import { disposableDatabase, startApi } from "../apps/api/test/fixture.mjs";
import { pageFetch } from "./fixtures/csrf";

const read = (name: string) => readFileSync(new URL("../" + name, import.meta.url), "utf8");
const publicUrl = "http://cli.example.test";

/** The code blocks, and the text around them. A block after `<!-- not run: … -->` needs a network. */
function parts(markdown: string) {
  const blocks: { language: string; notRun?: string; lines: string[] }[] = [], prose: string[] = [];
  let open: (typeof blocks)[number] | undefined, before = "";
  for (const line of markdown.split("\n")) {
    const fence = /^```(.*)/.exec(line);
    if (fence && open) open = undefined;
    else if (fence) blocks.push(open = { language: fence[1], notRun: /^<!-- not run: (.+) -->$/.exec(before)?.[1], lines: [] });
    else (open?.lines ?? prose).push(line);
    before = line;
  }
  expect(open, "a code block has no end").toBeUndefined();
  return { blocks, prose: prose.join("\n") };
}

type Row = Record<string, unknown>;
/** The answer and everything in it that has fields. */
const rows = (value: unknown): Row[] => value === null || typeof value !== "object" ? [] : [value as Row, ...Object.values(value).flatMap(rows)];
const at = (value: unknown, path: string) => path.split(".").reduce<unknown>((inner, key) => (inner as Row | undefined)?.[key], value);

interface Followed { code: number | null; out: string; err: string }
/** The steps whose answer names a command to go on with, and what comes of it. `later`: a step of the guide does it. No other step may name one. */
const followUps: Record<string, { says: RegExp; then?: (followed: Followed, first: Row) => void; later?: RegExp }> = {
  "reslope admin config set defaultVisibility=public --json": { says: /^reslope admin config set --help$/, then: ({ code, out }) => expect({ code, out }).toEqual({ code: 0, out: expect.stringContaining("--yes") }) },
  "reslope workspace defaults show design --json": { says: / login --allow workspaces$/, later: /^reslope login .*--allow \S*\bworkspaces\b/ },
  "reslope admin apply server.yaml --yes --json": { says: / admin diff server\.yaml$/, then: ({ code, out }) => expect({ code, out }).toEqual({ code: 6, out: expect.stringMatching(/Client\b[^]*Clients\b|Clients\b[^]*Client\b/) }) },
  "reslope admin log --limit 5 --json": { says: / admin log --limit 500 --json$/, then: ({ code, out }, first) => {
    expect(code).toBe(0);
    const { entries } = JSON.parse(out);
    expect(entries.length).toBeGreaterThan(5);
    expect(entries.slice(0, 5)).toEqual(first.entries);
  } },
  "reslope admin users list --sort storage --limit 1 --json": { says: / admin users list .*--cursor 1 --json$/, then: ({ code, out }, first) => {
    expect(code).toBe(0);
    const ids = [first, JSON.parse(out)].flatMap(({ accounts }) => accounts.map((row: Row) => row.id));
    expect(ids.sort()).toEqual(["usr_anna", "usr_ben"]);
  } },
  "reslope admin status --json": { says: / login --allow admin$/, later: /^reslope login .*--allow \S*\badmin\b/ },
};

/** The person opens the link in a browser, sees the powers and allows them. */
export const approving = (base: string, session: string, origin = publicUrl) => async (url: string) => {
  const send = (scopes?: string[]) => pageFetch()(base + "/api/v1/device/approve", { method: "POST",
    headers: { cookie: "reslope_session=" + session, origin, "content-type": "application/json" }, body: JSON.stringify({ user_code: new URL(url).searchParams.get("code"), scopes }), signal: AbortSignal.timeout(10_000) });
  let answer = await send();
  if (answer.status === 409) {
    const shown = await answer.json();
    expect(shown).toMatchObject({ code: "confirm_scopes", name: expect.any(String) });
    answer = await send(shown.scopes);
  }
  expect(answer.status, await answer.clone().text()).toBe(200);
};

export async function runAdminGuide(dir: string) {
  const { blocks, prose } = parts(read("docs/CLI-ADMIN.md")), install = parts(read("cli/README.md")).blocks[0];
  expect(blocks.filter(block => block.language !== "sh")).toEqual([]);
  expect(blocks.filter(block => block.notRun)).toEqual([{ ...install, notRun: "installation" }]);
  const steps = blocks.filter(block => !block.notRun).flatMap(block => block.lines).filter(line => line.trim()).map(line => {
    const [, command, comment = ""] = /^(.*?)(?:\s+# (.*))?$/.exec(line)!;
    expect(command, "Only these programs may run here").toMatch(/^(set \+x$|(reslope|export|unset|umask|sed|grep) )/);
    return { command, comment };
  });
  // The text names no command that is not run. It may leave out the end of one.
  const plain = (command: string) => command.replace(/\b[A-Z]+_(?=SLUG\b)/g, "");
  for (const [, command] of prose.matchAll(/`(reslope [^`]+)`/g)) expect(steps.some(step => (plain(step.command) + " ").startsWith(command + " ")), `The text names "${command}", and no block has it`).toBe(true);

  const operator = randomBytes(24).toString("hex"), session = randomBytes(24).toString("base64url"), now = Date.now(), work = join(dir, "work"), bin = join(dir, "bin"), opened = join(dir, "opened");
  for (const folder of [work, bin, join(dir, "home")]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(work, "operator.token"), operator + "\n", { mode: 0o600 });
  writeFileSync(join(work, "report.html"), "<!doctype html><title>Weekly report</title><h1>Weekly report</h1>", { mode: 0o600 });

  const database = await disposableDatabase();
  let server: Awaited<ReturnType<typeof startApi>> | undefined;
  try {
    server = await startApi({
      NODE_ENV: "production", RESLOPE_DATABASE_URL: database.url, RESLOPE_API_HOST: "127.0.0.1", RESLOPE_API_PORT: "0", RESLOPE_PUBLIC_URL: publicUrl,
      RESLOPE_STORAGE_DRIVER: "local", RESLOPE_DATA_DIR: join(dir, "data"), RESLOPE_ALLOWED_EMAIL_DOMAINS: "team.example.test", RESLOPE_RATE_LIMIT: "off",
      RESLOPE_PUBLISH_API_TOKEN: operator, RESLOPE_ADMIN_EMAILS: "anna@team.example.test",
    });
    // Both have signed in once, and Anna still is in her browser.
    for (const name of ["Anna", "Ben"]) {
      const id = "usr_" + name.toLowerCase();
      await database.pool.query("INSERT INTO users (id, tenant_id, auth_provider, provider_subject, email, email_verified, display_name, created_at, updated_at) VALUES ($1, 'init', 'oidc', $1, $2, true, $3, 1, 1)", [id, name.toLowerCase() + "@team.example.test", name]);
      await database.pool.query("INSERT INTO tenant_members (tenant_id, user_id) VALUES ('init', $1)", [id]);
    }
    await database.pool.query("INSERT INTO sessions (id, user_id, created_at, last_seen_at, expires_at, absolute_expires_at) VALUES ($1, 'usr_anna', $2, $2, $3, $3)", [createHash("sha256").update(session).digest("hex"), now, now + 3_600_000]);

    const { base } = server, approve = approving(base, session), environment: string[] = [], values = new Map<string, string>(), secrets = [operator];
    // The command line reaches this server and no other. Nothing opens a real browser, and a try is written down.
    writeFileSync(join(dir, "reslope.ts"), `const send = globalThis.fetch;
globalThis.fetch = Object.assign(async (input: string | URL | Request, init?: RequestInit) => {
  const { origin } = new URL(input instanceof Request ? input.url : input);
  if (origin !== ${JSON.stringify(new URL(base).origin)}) throw new Error("The guide may not send anything to " + origin);
  return send(input, init);
}, send);
const { run } = await import(${JSON.stringify(new URL("../cli/src/cli.ts", import.meta.url).pathname)});
process.exitCode = await run(process.argv.slice(2));
`);
    const record = `echo "$@" >> '${opened}'`;
    for (const [name, does] of [["reslope", `exec '${process.execPath}' --no-env-file --config=/dev/null '${join(dir, "reslope.ts")}' "$@"`], ["open", record], ["xdg-open", record]]) {
      writeFileSync(join(bin, name), `#!/bin/sh\n${does}\n`);
      chmodSync(join(bin, name), 0o755);
    }

    /** In a shell without a terminal, as an agent has it. */
    const shell = async (command: string) => {
      for (const [address] of command.matchAll(/https?:\/\/[^\s"']+|(?<=--base[= ])[^\s"']+/g)) expect(address, `${command}\nwould go to another server`).toBe(base);
      const child = spawn("/bin/sh", ["-c", [...environment, command].join("\n")], { cwd: work, stdio: ["ignore", "pipe", "pipe"], detached: true, env: { PATH: bin + ":" + process.env.PATH, HOME: join(dir, "home") } });
      // The whole group: a command that the shell started would keep the pipes open.
      const stop = () => { try { process.kill(-child.pid!, "SIGKILL"); } catch { /* It has ended. */ } };
      let out = "", err = "", late = false, approval: Promise<void> | undefined;
      const timer = setTimeout(() => { late = true; stop(); }, 45_000);
      const look = () => {
        const url = /\S+\/activate\?code=\S+(?=\s)/.exec(out + err)?.[0];
        if (url && !approval) (approval = approve(url)).catch(stop);
      };
      child.stdout.setEncoding("utf8").on("data", part => { out += part; look(); });
      child.stderr.setEncoding("utf8").on("data", part => { err += part; look(); });
      const code = await new Promise<number | null>((resolve, reject) => child.on("error", reject).on("close", resolve)).finally(() => clearTimeout(timer));
      await approval;
      expect(late, `${command}\ndid not end in time\n${out}${err}`).toBe(false);
      expect(existsSync(opened), `${command}\nopened a browser`).toBe(false);
      for (const secret of secrets) expect((out + err).includes(secret), `${command}\nshows a secret`).toBe(false);
      return { code, out, err };
    };

    const NAME = "[A-Z][A-Z_]+", names = [...new Set(steps.flatMap(({ comment }) => [...comment.matchAll(new RegExp(`(${NAME}) is \\.`, "g"))].map(([, name]) => name)))].sort((a, b) => b.length - a.length);
    const seen = new Set<string>();
    for (const { command: written, comment } of steps) {
      const known = (name: string) => {
        expect(values.has(name), `${written}: no command before it gives ${name}`).toBe(true);
        return values.get(name)!;
      };
      const command = written.replaceAll("https://artifacts.example.test", base).replace(new RegExp(`\\b(${names.join("|")})\\b`, "g"), known);
      const { code, out, err } = await shell(command), where = `${written}\n${out}${err}`;
      let left = comment, checks = 0;
      /** Takes what it understands out of the comment. */
      const each = (pattern: string, check: (...groups: string[]) => void) => { left = left.replace(new RegExp(pattern, "g"), (_, ...groups) => { checks++; check(...groups); return ""; }); };
      let exit = 0;
      each("^exit (\\d+)", digit => { exit = Number(digit); });
      expect(code, where).toBe(exit);

      const file = / > (\S+\.json)$/.exec(command)?.[1], json = command.includes(" --json");
      const answer: Row = !json ? {} : JSON.parse((file ? readFileSync(join(work, file), "utf8") : out) || err.trim().split("\n").at(-1)!);
      if (file) {
        const hidden = rows(answer).flatMap(({ url, token }) => [url, token]).filter(value => typeof value === "string");
        expect(hidden, `${written}: the file has no secret`).not.toEqual([]);
        secrets.push(...hidden);
        for (const secret of hidden) expect((out + err).includes(secret), `${written}\nshows the link`).toBe(false);
      }
      each(`"([\\w.]+)": ("[^"]*"|\\[[^\\]]*\\]|-?\\d+|true|false|null|${NAME})(?: for ([\\w@.-]+))?`, (key, value, whom) => {
        const wanted = JSON.parse(value.replace(new RegExp(`^${NAME}$|(?<=\\[)${NAME}(?=\\])`), name => JSON.stringify(known(name)))), row = values.get(whom) ?? whom;
        const found = key.includes(".") ? [at(answer, key)] : rows(answer).filter(one => Object.hasOwn(one, key) && (!whom || Object.values(one).includes(row))).map(one => one[key]);
        expect(found, `${key} in ${where}`).not.toEqual([]);
        for (const one of found) expect(one, `every ${key} in ${where}`).toEqual(wanted);
      });
      each('"(\\w+)"', key => expect(rows(answer).some(one => ![undefined, null, ""].includes(one[key] as null) && String(one[key]) !== ""), `${key} in ${where}`).toBe(true));
      each(`(${NAME}) is \\.([\\w.]+)`, (name, path) => {
        expect(at(answer, path), `${name} in ${where}`).toEqual(expect.any(String));
        values.set(name, at(answer, path) as string);
      });
      each(`^prints (${NAME})`, name => expect(out.trim(), where).toBe(known(name)));
      expect(left, `${written}: a part of the comment is not checked`).not.toMatch(/["[\]{}]|\bexit\b|\bprints\b|\bis \./);
      if (json) expect(checks, `${written}: nothing says what to check`).toBeGreaterThan(0);
      if (/^(export|set|umask|unset) /.test(command)) environment.push(command);

      const error = code && !out ? answer.error as { next?: string; message: string } | undefined : undefined;
      const inText: string[] = (error?.message ?? err).match(/\breslope --(?:base|account)=.*$/gm) ?? [];
      // The text can go on behind the command that `next` has alone.
      const said = error?.next ? [error.next, ...inText.filter(line => !line.startsWith(error.next!))] : inText, expected = followUps[written];
      // The same command stands in the guide with and without the power, and only the refusal names the next one.
      if (!expected || !said.length && !code && steps.some(step => step.command === written && step.comment.startsWith("exit"))) { expect(said, `${where}\nnames a command that the list does not have`).toEqual([]); continue; }
      seen.add(written);
      expect(said, where).toEqual([expect.stringMatching(expected.says)]);
      if (expected.later) expect(steps.slice(steps.findIndex(step => step.command === written) + 1).some(step => expected.later!.test(step.command)), `${written}: a later step does it`).toBe(true);
      expected.then?.(await shell(said[0]), answer);
    }
    expect([...seen].sort(), "steps that must name a command to go on with").toEqual(Object.keys(followUps).sort());
    // They have addresses of people, the link or a token.
    for (const entry of readdirSync(work, { withFileTypes: true })) if (entry.isFile()) expect(statSync(join(work, entry.name)).mode & 0o077, `others can read ${entry.name}`).toBe(0);
  } finally {
    try { await server?.stop(); } finally { await database.close(); }
  }
}
