/**
 * Runs the commands of docs/CLI-ADMIN.md, as they stand there and in that order, against an empty server. Called by test/cli-server.integration.test.ts.
 * The comment beside a command is checked too: `exit 6`, `"changed": true` (somewhere in the answer), `"effects"` (the answer has it) and `SLUG is .slug` (for later commands).
 */
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "vitest";
import { disposableDatabase, startApi } from "../apps/api/test/fixture.mjs";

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

/** Every value that the answer has under this name, at any depth. */
const named = (value: unknown, name: string): unknown[] => value === null || typeof value !== "object" ? []
  : Object.entries(value).flatMap(([key, inner]) => [...key === name ? [inner] : [], ...named(inner, name)]);

/** The person opens the link in a browser, sees the powers and allows them. */
export const approving = (base: string, session: string, origin = publicUrl) => async (url: string) => {
  const send = (scopes?: string[]) => fetch(base + "/api/v1/device/approve", { method: "POST",
    headers: { cookie: "reslope_session=" + session, origin, "content-type": "application/json" }, body: JSON.stringify({ user_code: new URL(url).searchParams.get("code"), scopes }) });
  let answer = await send();
  if (answer.status === 409) {
    const shown = await answer.json();
    expect(shown).toMatchObject({ code: "confirm_scopes", name: expect.stringMatching(/^reslope on /) });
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
    return { command, comment };
  });
  // The text names no command that is not run. It may leave out the end of one.
  const plain = (command: string) => command.replace(/\b[A-Z]+_(?=SLUG\b)/g, "");
  for (const [, command] of prose.matchAll(/`(reslope [^`]+)`/g)) expect(steps.some(step => (plain(step.command) + " ").startsWith(command + " ")), `The text names "${command}", and no block has it`).toBe(true);

  const operator = randomBytes(24).toString("hex"), session = randomBytes(24).toString("base64url"), now = Date.now(), work = join(dir, "work"), bin = join(dir, "bin");
  for (const folder of [work, bin, join(dir, "home")]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(work, "operator.token"), operator + "\n", { mode: 0o600 });
  writeFileSync(join(work, "report.html"), "<!doctype html><title>Weekly report</title><h1>Weekly report</h1>");
  writeFileSync(join(dir, "reslope.ts"), `import { run } from ${JSON.stringify(new URL("../cli/src/cli.ts", import.meta.url).pathname)};\nprocess.exitCode = await run(process.argv.slice(2));\n`);
  // Nothing opens a real browser.
  for (const [name, does] of [["reslope", `exec '${process.execPath}' --no-env-file --config=/dev/null '${join(dir, "reslope.ts")}' "$@"`], ["open", "exit 0"], ["xdg-open", "exit 0"]]) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${does}\n`);
    chmodSync(join(bin, name), 0o755);
  }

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

    const { base } = server, approve = approving(base, session), environment: string[] = [], values = new Map<string, string>();
    /** In a shell without a terminal, as an agent has it. */
    const shell = async (command: string) => {
      const child = spawn("/bin/sh", ["-c", [...environment, command].join("\n")], { cwd: work, stdio: ["ignore", "pipe", "pipe"], timeout: 45_000,
        env: { PATH: bin + ":" + process.env.PATH, HOME: join(dir, "home"), RESLOPE_CONFIG_DIR: join(dir, "profile") } });
      let out = "", err = "", approval: Promise<void> | undefined;
      const look = () => { const url = /\S+\/activate\?code=\S+(?=\s)/.exec(out + err)?.[0]; if (url) approval ??= approve(url); };
      child.stdout.setEncoding("utf8").on("data", part => { out += part; look(); });
      child.stderr.setEncoding("utf8").on("data", part => { err += part; look(); });
      const code = await new Promise<number | null>((resolve, reject) => child.on("error", reject).on("close", resolve));
      await approval;
      expect(out + err, command).not.toContain(operator);
      return { code, out, err };
    };
    const names = [...new Set(steps.flatMap(({ comment }) => [...comment.matchAll(/([A-Z][A-Z_]+) is \./g)].map(([, name]) => name)))].sort((a, b) => b.length - a.length);
    for (const { command: written, comment } of steps) {
      const command = written.replaceAll("https://artifacts.example.test", base).replace(new RegExp(`\\b(${names.join("|")})\\b`, "g"), name => {
        expect(values.has(name), `${written}: no command before it gives ${name}`).toBe(true);
        return values.get(name)!;
      });
      const { code, out, err } = await shell(command), where = `${written}\n${out}${err}`;
      expect(code, where).toBe(Number(/^exit (\d)/.exec(comment)?.[1] ?? 0));
      if (/^(export|unset) /.test(command)) { environment.push(command); continue; }
      const last = err.trim().split("\n").at(-1)!, answer = !command.endsWith("--json") ? undefined : JSON.parse(out || last);
      const pair = /"(\w+)": ("[^"]*"|-?\d+|true|false|null|\[\])/g;
      for (const [, key, value] of comment.matchAll(pair)) expect(named(answer, key), `${key} in ${where}`).toContainEqual(JSON.parse(value));
      for (const [, key] of comment.replace(pair, "").matchAll(/"(\w+)"/g)) expect(named(answer, key), `${key} in ${where}`).not.toEqual([]);
      for (const [, name, path] of comment.matchAll(/([A-Z][A-Z_]+) is \.([\w.]+)/g)) {
        const value = path.split(".").reduce<unknown>((inner, key) => (inner as Record<string, unknown> | undefined)?.[key], answer);
        expect(value, `${name} in ${where}`).toEqual(expect.any(String));
        values.set(name, value as string);
      }
      // What the answer says to run next works too. "To leave one out, end them first: … logout" is a choice, not the next step.
      const next = (code && !out ? answer?.error.next : undefined) ?? /: (reslope --(?:base|account)=(?!.* logout ).*)$/m.exec(out ? err : answer?.error.message ?? err)?.[1];
      if (next) {
        const followed = await shell(next);
        expect([0, 6], `${written}\nsays to run: ${next}\n${followed.out}${followed.err}`).toContain(followed.code);
      }
    }
  } finally {
    try { await server?.stop(); } finally { await database.close(); }
  }
}
