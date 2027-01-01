import { __resetStorageForTests } from "@/lib/storage";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, vi } from "vitest";
import { closeDbForTests } from "@/lib/db";
import { __resetRateLimitForTests } from "@/lib/ratelimit";

export function isolatedSharing(env: Record<string, string> = {}) {
  beforeEach(() => {
    const directory = mkdtempSync(join(tmpdir(), "sharing-"));
    vi.stubEnv("RESLOPE_DATA_DIR", directory);
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    __resetRateLimitForTests();
    return async () => {
      vi.restoreAllMocks();
      await closeDbForTests();
      __resetStorageForTests();
      vi.unstubAllEnvs();
      __resetRateLimitForTests();
      rmSync(directory, { force: true, recursive: true });
    };
  });
}
