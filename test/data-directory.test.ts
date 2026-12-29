import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { closeDbForTests } from "@/lib/db";
import { flushAfterResponseForTests } from "@/lib/deferred-work";
import { createSite } from "@/lib/sites";
import { folderFiles } from "./helpers";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "data-directory-"));
  vi.stubEnv("RESLOPE_DATA_DIR", dir);
});
afterEach(async () => {
  await flushAfterResponseForTests();
  await closeDbForTests();
  rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

// The storage is kept from one test to the next. `setup.ts` has to let go of it, or the second one writes into the folder of the first.
it.each(["the first test", "a later test"])("keeps what %s creates in the test's own data directory", async () => {
  const { site } = await createSite({ mode: "folder", files: folderFiles({ "index.html": "<p>Boat plan</p>" }) });
  expect(existsSync(join(dir, "sites", site.id))).toBe(true);
});
