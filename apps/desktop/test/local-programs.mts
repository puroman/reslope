import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Makes programs in `folder` that only pretend to be a database and a server, without any real part. Each waits while the file `hold-<name>` is there: `initdb`, `keeper` and `server`.
 * With a file `fail-<name>` it says what is in it, and ends.
 * The database and the server take their time to stop while `hold-end` is there. The server answers everything with an error while `error-500` is there.
 */
export function pretend(folder: string) {
  const program = (path: string, name: string, then: string) => {
    writeFileSync(join(folder, path), `#!/bin/sh\nwhile [ -e "${folder}/hold-${name}" ]; do sleep 0.05; done\nif [ -e "${folder}/fail-${name}" ]; then cat "${folder}/fail-${name}" >&2; exit 1; fi\n${then}\n`);
    chmodSync(join(folder, path), 0o755);
  };
  for (const path of ["bin", "postgres/bin", "server"]) mkdirSync(join(folder, path), { recursive: true });
  release(folder, "1.0.0");
  program("postgres/bin/initdb", "initdb", "exit 0");
  program("postgres/bin/postgres", "postgres", "cat > /dev/null");
  program("bin/keeper", "keeper", `echo ready\ncat > /dev/null\nwhile [ -e "${folder}/hold-end" ]; do sleep 0.05; done`);
  program("bin/bun", "server", `exec "${process.execPath}" "${join(import.meta.dirname, "local-server.mts")}" "${folder}"`);
}

/** Says that the programs belong to this version of the app. */
export const release = (folder: string, release: string) => writeFileSync(join(folder, "version.json"), JSON.stringify({ release, postgres: "18.0" }));
