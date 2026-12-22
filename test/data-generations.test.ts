import path from "node:path";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { ListObjectsV2Command, S3Client, type ListObjectsV2CommandOutput } from "@aws-sdk/client-s3";
import { expect, it, vi } from "vitest";
import { dataPath } from "@/lib/config";
import { openBucket } from "@/lib/storage/connect";
import { generations } from "@/lib/storage/rules/assets";
import { getGenerations, newDataGenerationKey } from "@/lib/storage";
import { checkDataGenerationReconcile, checkDataGenerations } from "./data-generations.contract";

it("stores immutable local generations outside version trees", async () => {
  await checkDataGenerations();
});

it("preserves local generations during a destructive orphan sweep", checkDataGenerationReconcile);

it("keeps staging files out of generation listings and rejects symlinked namespaces", async () => {
  const storage = getGenerations();
  const site = "site_generation_staging";
  const key = newDataGenerationKey(site, 1);
  const root = dataPath("sites", site, "_data");
  await mkdir(path.join(root, ".write-fixture"), { recursive: true });
  await writeFile(path.join(root, ".write-fixture", "snapshot"), Buffer.from("partial"));
  expect(await storage.listDataGenerations(site)).toEqual([]);

  const alias = "site_generation_alias";
  await symlink(site, dataPath("sites", alias));
  await expect(storage.writeDataGeneration(alias, newDataGenerationKey(alias, 1), Buffer.from("unsafe"))).rejects.toThrow();

  await storage.writeDataGeneration(site, key, Buffer.from("complete"));
  expect((await storage.listDataGenerations(site)).map(entry => entry.key)).toEqual([key]);
});

it("rejects a truncated S3 generation listing without a continuation token", async ({ onTestFinished }) => {
  for (const [key, value] of Object.entries({
    RESLOPE_S3_ENDPOINT: "http://127.0.0.1:1",
    RESLOPE_S3_BUCKET: "unused",
    RESLOPE_S3_ACCESS_KEY_ID: "unused",
    RESLOPE_S3_SECRET_ACCESS_KEY: "unused",
  })) vi.stubEnv(key, value);
  const listingClient: { send(command: ListObjectsV2Command): Promise<ListObjectsV2CommandOutput> } = S3Client.prototype;
  const send = vi.spyOn(listingClient, "send").mockResolvedValue({ $metadata: {}, IsTruncated: true });
  onTestFinished(() => { send.mockRestore(); vi.unstubAllEnvs(); });
  await expect(generations(openBucket()).listDataGenerations("site_one")).rejects.toThrow("invalid object listing continuation");
});
