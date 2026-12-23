import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { it as test, vi } from "vitest";
import { startFakeServer, type FakeServer } from "./fake-server.js";

export const it = test.extend<{ dir: string; server: FakeServer }>({
  dir: async ({}, exercise) => {
    const dir = mkdtempSync(join(tmpdir(), "terminal-library-"));
    vi.stubEnv("RESLOPE_CONFIG_DIR", join(dir, "profile"));
    for (const key of ["RESLOPE_TOKEN", "RESLOPE_URL", "RESLOPE_ONE_SHOT_LIMIT"]) vi.stubEnv(key, undefined);
    try { await exercise(dir); }
    finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  },
  server: async ({ dir }, exercise) => {
    const server = await startFakeServer();
    try { await exercise(server); }
    finally { await server.close(); }
  },
});

export function put(dir: string, name: string, contents: string | Uint8Array) {
  const file = join(dir, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, contents);
  return file;
}
