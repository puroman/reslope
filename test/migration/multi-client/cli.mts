import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, readFile, readdir, realpath } from "node:fs/promises";
import { delimiter, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import type { TestContext } from "node:test";
import { exec, root } from "../../../apps/api/test/fixture.mts";

export async function installCli(directory: string, publicUrl: string, { token }: { token?: string } = {}) {
  const { stdout } = await exec("npm", ["pack", "--json", "--pack-destination", directory], {
    cwd: new URL("cli/", root), timeout: 45_000,
  });
  const [{ filename }] = JSON.parse(stdout);
  const installed = join(directory, "installed");
  await mkdir(installed);
  await exec("npm", ["install", "--prefix", installed, "--omit=dev", "--engine-strict", "--ignore-scripts",
    "--no-audit", "--no-fund", join(directory, filename)], { timeout: 45_000 });
  const binary = join(installed, "node_modules", ".bin", "reslope");
  assert.equal(await realpath(binary), join(await realpath(installed), "node_modules", "reslope", "bin", "reslope.js"));
  const profile = join(directory, "profile");
  const options = {
    cwd: directory,
    env: {
      PATH: [dirname(process.execPath), process.env.PATH].filter(Boolean).join(delimiter),
      RESLOPE_URL: publicUrl,
      RESLOPE_CONFIG_DIR: profile,
      ...(token && { RESLOPE_TOKEN: token }),
    },
  };

  return {
    async run(...args: string[]) {
      const { stdout } = await exec(binary, ["--json", ...args], { ...options, timeout: 30_000 });
      return JSON.parse(stdout);
    },
    async deviceToken() {
      const tokens = join(profile, "tokens");
      const files = await readdir(tokens);
      assert.equal(files.length, 1, "the isolated CLI profile should contain one approved device credential");
      const token = (await readFile(join(tokens, files[0]), "utf8")).trim();
      assert.ok(token.startsWith("ahp_"), "device authorization should issue a personal credential");
      return token;
    },
    login(t: Pick<TestContext, "after">) {
      const child = spawn(binary, ["login", "--no-open"], { ...options, stdio: ["ignore", "pipe", "pipe"] });
      let diagnostics = "";
      const link = Promise.withResolvers<string>();
      child.stderr.setEncoding("utf8").on("data", value => { diagnostics += value; });
      createInterface({ input: child.stdout }).on("line", line => {
        if (line.startsWith("http://")) link.resolve(line.trim());
      });
      const completed = new Promise<void>((resolve, reject) => {
        child.once("error", reject);
        child.once("close", (code, signal) => {
          if (code === 0) resolve();
          else reject(new Error(`CLI login exited (${code ?? signal}): ${diagnostics.trim()}`));
        });
      });
      const timer = setTimeout(() => link.reject(new Error("Timed out waiting for the CLI device verification URL")), 10_000);
      const verificationUrl = Promise.race([
        link.promise,
        completed.then(() => { throw new Error("CLI login exited before browser approval"); }),
      ]).finally(() => clearTimeout(timer));
      t.after(async () => {
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
        await completed.catch(() => {});
      });
      return { verificationUrl, completed };
    },
  };
}
