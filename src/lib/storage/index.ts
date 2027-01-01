import { randomUUID } from "node:crypto";
import { config } from "@/lib/config";
import { VersionedS3Storage } from "@/lib/versioned-s3";
import { openBucket, settings } from "./connect";
import { Disk } from "./disk";
import { attachments, generations, siteMedia, thumbnails } from "./rules/assets";
import { generationKey, type StoragePathMode } from "./rules/paths";
import { Versions } from "./rules/versions";

export { safeRelativePath, dataGenerationFilename, storageKey } from "./rules/paths";
export { PackedRangeError, type PathKind } from "./rules/objects";
export type { Generations } from "./rules/assets";

export const newDataGenerationKey = (site: string, number: number | bigint) => generationKey(site, number, randomUUID());

function connect(mode: StoragePathMode) {
  const driver = config.storageDriver;
  if (driver === "local") {
    const io = new Disk(config.dataDir);
    return { io, versions: new Versions(io, settings(mode, false)), downloads: {} };
  }
  if (driver === "s3") {
    const io = openBucket(mode);
    const versions = new VersionedS3Storage(mode, io);
    return { io, versions, downloads: versions };
  }
  throw new Error(`unknown RESLOPE_STORAGE_DRIVER: ${driver}`);
}

const connections = new Map<StoragePathMode, ReturnType<typeof connect>>();
function connection(mode: StoragePathMode = "website") {
  const active = connections.get(mode) ?? connect(mode);
  connections.set(mode, active);
  return active;
}

function assets() {
  const { io } = connection();
  return { attachments: attachments(io), thumbnails: thumbnails(io), generations: generations(io), media: siteMedia(io) };
}
let files: ReturnType<typeof assets> | undefined;
export const getAttachments = () => (files ??= assets()).attachments;
export const getThumbnails = () => (files ??= assets()).thumbnails;
export const getMedia = () => (files ??= assets()).media;
export const getGenerations = () => (files ??= assets()).generations;

type RemoteExtras = Partial<Pick<VersionedS3Storage, "fileDigest" | "downloadUrl" | "exportDownloadUrl" | "reconcileContent">>;
type Reader = Pick<VersionedS3Storage, "read" | "readRange" | "sizeOf" | "list" | "stat"> & Pick<RemoteExtras, "fileDigest">;
export type Publisher = Reader & Pick<Versions, "writeFileToVersion" | "writeVersionFiles" | "copyVersionTree" | "measureVersion" | "removeVersion">;
type Cleanup = Pick<Versions, "listStoredVersions" | "removeSite" | "removeVersion"> & Pick<RemoteExtras, "reconcileContent">;
type Uploads = Reader & Pick<Versions, "writeStreamToVersion" | "writeFileToVersion">;
export const getStorage = (mode?: StoragePathMode): Reader => connection(mode).versions;
export const getPublisher = (mode?: StoragePathMode): Publisher => connection(mode).versions;
export const getUploads = (mode?: StoragePathMode): Uploads => connection(mode).versions;
export const getCleanup = (): Cleanup => connection().versions;
export const getDownloads = (): Pick<RemoteExtras, "downloadUrl" | "exportDownloadUrl"> => connection("package").downloads;

export function __resetStorageForTests() {
  connections.clear();
  files = undefined;
}
