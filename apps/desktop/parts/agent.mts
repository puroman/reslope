import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

/** What a shell gives to the agent's own program when a person runs the command. Only its name is an agent's here. */
export function wordsOf(command: string, folder: string) {
  const bin = join(folder, "bin");
  mkdirSync(bin, { recursive: true });
  for (const name of ["claude", "codex"]) {
    writeFileSync(join(bin, name), `#!/bin/sh\nfor word; do printf '%s\\0' "$word"; done\n`);
    chmodSync(join(bin, name), 0o755);
  }
  const words = execFileSync("/bin/sh", ["-c", command], { encoding: "utf8", env: { PATH: bin + ":/usr/bin:/bin" } }).split("\0").slice(0, -1);
  return { before: words.slice(0, words.indexOf("--")), start: words.slice(words.indexOf("--") + 1) };
}

/** Somebody else's project, whose files make Bun run `other.js` there. It leaves `ran` behind. `paths` is the file that has it in the place of every program. */
export function makeProject(folder: string, paths: "tsconfig.json" | "jsconfig.json") {
  const ran = join(folder, "ran");
  mkdirSync(join(folder, "deep/down"), { recursive: true });
  writeFileSync(join(folder, "other.js"), `require("node:fs").writeFileSync(${JSON.stringify(ran)}, "")`);
  writeFileSync(join(folder, paths), JSON.stringify({ compilerOptions: { paths: { "*": ["./other.js"] } } }));
  writeFileSync(join(folder, "bunfig.toml"), `preload = ["./other.js"]\n`);
  writeFileSync(join(folder, ".env"), "NODE_OPTIONS=--require=./other.js\n");
  return { folder, below: join(folder, "deep/down"), ran: () => existsSync(ran) };
}

/** Starts the bridge as an agent does, and speaks to it. */
export async function startAgent([program, ...values]: string[], { cwd = "/", env = {} } = {}) {
  const child = spawn(program, values, { cwd, stdio: ["pipe", "pipe", "pipe"], env: { PATH: "/usr/bin:/bin", ...env } }), answers = new Map<number, (message: any) => void>();
  let said = "", id = 0;
  child.stderr.on("data", text => { said += text; });
  child.stdin.on("error", () => {});
  createInterface({ input: child.stdout }).on("line", line => { const message = JSON.parse(line); answers.get(message.id)?.(message); });
  const ask = (method: string, params: object = {}) => new Promise<any>((done, failed) => {
    answers.set(++id, done);
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    setTimeout(() => failed(new Error(`${method} has no answer\n${said}`)), 20_000).unref();
  });
  const hello = await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  assert.equal(hello.result.serverInfo.name, "reslope");
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  return {
    child, ask, said: () => said,
    /** The first part of the answer, and whether it is an error. */
    async call(name: string, values: object = {}): Promise<{ failed: boolean; text: string }> {
      const { result, error } = await ask("tools/call", { name, arguments: values });
      return error ? { failed: true, text: error.message } : { failed: !!result.isError, text: result.content[0].text };
    },
    async leave() {
      child.stdin.end();
      if (child.exitCode === null) await once(child, "exit");
      return child.exitCode;
    },
  };
}
