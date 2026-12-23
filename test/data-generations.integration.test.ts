import { describe, it, vi } from "vitest";
import { __resetStorageForTests } from "@/lib/storage";
import { remoteVersions } from "@/lib/storage/connect";
import { VersionedS3Storage } from "@/lib/versioned-s3";
import { checkDataGenerationReconcile, checkDataGenerations } from "./data-generations.contract";

describe.skipIf(process.env.RESLOPE_TEST_DATA_GENERATIONS !== "1")("S3 data generations", () => {
  it("stores immutable generations in a plain S3 bucket", async () => {
    await checkDataGenerations(remoteVersions());
  });

  it("stores generations separately from versioned S3 history", async () => {
    vi.stubEnv("RESLOPE_S3_HISTORY", "on");
    try {
      await checkDataGenerations(new VersionedS3Storage());
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

it.skipIf(process.env.RESLOPE_TEST_DATA_GENERATIONS !== "1")(
  "preserves S3 generations during a destructive orphan sweep",
  async () => {
    vi.stubEnv("RESLOPE_STORAGE_DRIVER", "s3");
    vi.stubEnv("RESLOPE_S3_HISTORY", "on");
    __resetStorageForTests();
    try {
      await checkDataGenerationReconcile();
    } finally {
      __resetStorageForTests();
      vi.unstubAllEnvs();
    }
  },
);
