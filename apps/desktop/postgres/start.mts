/** For the tests: a new database in `data`, made and run by the PostgreSQL in `folder`, that answers on a socket in `sockets`. */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";

export async function startPostgres(folder: string, data: string, sockets: string) {
  const { username } = userInfo(), env = { PATH: "/usr/bin:/bin" };
  mkdirSync(sockets, { mode: 0o700 });
  execFileSync(join(folder, "bin/initdb"), ["-D", data, "-U", username, "--auth=peer", "--encoding=UTF8", "--locale-provider=builtin", "--locale=C.UTF-8"], { env });
  const server = spawn(join(folder, "bin/postgres"), ["-D", data, "-k", sockets, "-c", "listen_addresses="], { env, stdio: ["ignore", "ignore", "pipe"] });
  let said = "";
  server.stderr.on("data", text => { said += text; });
  const ended = once(server, "exit");
  try {
    for (const end = Date.now() + 20_000; !said.includes("ready to accept connections"); await Bun.sleep(50)) assert.ok(server.exitCode === null && Date.now() < end, said);
  } catch (error) { server.kill("SIGKILL"); throw error; }
  return {
    url: `postgres://${encodeURIComponent(username)}@localhost/postgres?host=${encodeURIComponent(sockets)}`,
    said: () => said,
    /** "Fast": ends the connections and writes everything. */
    stop() { server.kill("SIGINT"); return ended; },
  };
}
