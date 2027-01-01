import { __resetStorageForTests } from "@/lib/storage";
import { beforeEach, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDbForTests } from "@/lib/db";

export function enableSignIn() {
  vi.stubEnv("RESLOPE_OIDC_ISSUER", "https://idp.example/oidc");
  vi.stubEnv("RESLOPE_OIDC_CLIENT_ID", "cid");
  vi.stubEnv("RESLOPE_OIDC_CLIENT_SECRET", "secret");
}
export function visibilityDatabase(oidc = false) {
  beforeEach(() => {
    const dir = mkdtempSync(join(tmpdir(), "visibility-"));
    vi.stubEnv("RESLOPE_DATA_DIR", dir);
    if (oidc) enableSignIn();
    else for (const key of ["RESLOPE_OIDC_ISSUER", "RESLOPE_OIDC_CLIENT_ID", "RESLOPE_OIDC_CLIENT_SECRET"]) vi.stubEnv(key, undefined);
    return async () => {
      await closeDbForTests();
      __resetStorageForTests();
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    };
  });
}
