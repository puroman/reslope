import { randomUUID } from "node:crypto";
import { S3Client } from "@aws-sdk/client-s3";
import { config, limits } from "@/lib/config";
import { Bucket } from "./bucket";
import { RemoteVersions } from "./rules/downloads";
import type { StoragePathMode } from "./rules/paths";

export function settings(mode: StoragePathMode, remote: boolean) {
  return { limits, mode, parallel: remote ? 16 : 1, downloads: remote, discardPartial: remote, stagingId: () => "staging_" + randomUUID() };
}

export function openBucket(mode: StoragePathMode = "website") {
  const { endpoint, region, bucket, forcePathStyle, accessKeyId, secretAccessKey, cacheBytes } = config.s3;
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new Error("s3 driver needs RESLOPE_S3_ENDPOINT / _BUCKET / _ACCESS_KEY_ID / _SECRET_ACCESS_KEY");
  }
  const requestHandler = mode === "package"
    ? { connectionTimeout: 10_000, requestTimeout: 60_000, throwOnRequestTimeout: true } : undefined;
  const client = new S3Client({
    requestHandler, endpoint, region, forcePathStyle, credentials: { accessKeyId, secretAccessKey },
    requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED",
  });
  return new Bucket(client, bucket, cacheBytes);
}

export function remoteVersions(mode: StoragePathMode = "website", bucket = openBucket(mode), root = "sites") {
  return new RemoteVersions(bucket, settings(mode, true), root);
}
