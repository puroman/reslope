import { BadRequestError } from "@/lib/errors";
import type { UploadFile } from "@/lib/types";
import { siteMedia, thumbnails } from "./assets";
import { mapLimit, StorageError, UnsafeObjectPath, type Objects } from "./objects";
import { DATA_GENERATIONS_DIR, safeRelativePath, sitePrefix, treePrefix, type StoragePathMode } from "./paths";

type Limits = { maxFiles: number; maxBytes: number; maxFileBytes: number };
export type Settings = {
  limits: Limits;
  mode: StoragePathMode;
  stagingId(): string;
  parallel: number;
  downloads: boolean;
  discardPartial: boolean;
};

export function measureUpload(files: readonly UploadFile[], limits: Limits) {
  const fileCount = files.length;
  if (!fileCount) throw new BadRequestError("a version needs at least one file");
  if (fileCount > limits.maxFiles) throw new BadRequestError(`too many files: ${fileCount} > ${limits.maxFiles}`);
  let byteSize = 0;
  for (const { bytes, relpath } of files) {
    if (bytes.length > limits.maxFileBytes) throw new BadRequestError(`file too large: ${relpath} (${bytes.length} bytes)`);
    byteSize += bytes.length;
  }
  if (byteSize > limits.maxBytes) throw new BadRequestError(`site too large: ${byteSize} bytes > ${limits.maxBytes}`);
  return { byteSize, fileCount };
}

export class Versions {
  constructor(protected io: Objects, private settings: Settings, protected root = "sites") {}
  protected get pathMode() { return this.settings.mode; }

  protected key(site: string, version: string, path: string) {
    return treePrefix(site, version, this.root) + safeRelativePath(path, this.pathMode);
  }

  async read(site: string, version: string, path: string): Promise<Uint8Array> {
    const root = treePrefix(site, version, this.root);
    try {
      return (await this.io.get(this.key(site, version, path), { root, cache: true })).bytes;
    } catch (error) {
      // Preview treats an unsafe whole file as a bad request and hides the reason.
      if (error instanceof UnsafeObjectPath) throw new Error(error.message);
      throw error;
    }
  }

  async readRange(site: string, version: string, path: string, start: number, end: number) {
    return this.io.get(this.key(site, version, path), { root: treePrefix(site, version, this.root), range: [start, end] });
  }

  async stat(site: string, version: string, path: string) {
    return (await this.io.inspect(this.key(site, version, path), true)).kind;
  }

  async sizeOf(site: string, version: string, path: string) {
    return (await this.io.inspect(this.key(site, version, path))).size;
  }

  async list(site: string, version: string) {
    const dir = treePrefix(site, version, this.root), names = [];
    for await (const item of this.io.scan(dir, "names")) names.push(item.key.substring(dir.length));
    return names.sort();
  }

  async measureVersion(site: string, version: string) {
    let fileCount = 0, byteSize = 0;
    for await (const item of this.io.scan(treePrefix(site, version, this.root))) {
      fileCount++;
      byteSize += item.byteSize;
    }
    return { byteSize, fileCount };
  }

  async writeFileToVersion(site: string, version: string, path: string, bytes: Uint8Array) {
    const max = this.settings.limits.maxFileBytes;
    if (bytes.length > max) throw new BadRequestError(`file too large: ${path} (${bytes.length} bytes > ${max})`);
    await this.writeStoredFile(site, version, path, bytes);
  }

  /** For bytes the server holds already. The operator may have lowered the limit for uploads since. */
  async writeStoredFile(site: string, version: string, path: string, bytes: Uint8Array) {
    try {
      await this.io.put(this.key(site, version, path), bytes, { cache: true });
    } catch (error) {
      if (["ENOTDIR", "EEXIST", "EISDIR"].includes((error as NodeJS.ErrnoException)?.code ?? "")) {
        throw new BadRequestError(`File/directory collision: ${path}`);
      }
      throw error;
    }
  }

  async writeStreamToVersion(site: string, version: string, path: string, body: ReadableStream<Uint8Array>) {
    const key = this.key(site, version, path), { limits, stagingId } = this.settings;
    let size = 0;
    const counted = body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(bytes, output) {
        size += bytes.length;
        if (size > limits.maxFileBytes) throw new StorageError(`file too large: ${path}`);
        output.enqueue(bytes);
      },
    }));
    await this.io.put(key, counted, { staging: treePrefix(site, stagingId(), this.root) });
    return size;
  }

  private async publish(prefix: string, write: () => Promise<void>) {
    try { await write(); }
    catch (error) {
      if (this.settings.discardPartial) await this.io.remove(prefix).catch(() => {});
      throw error;
    }
  }

  async writeVersionFiles(site: string, version: string, files: readonly UploadFile[]) {
    const batch = files.map(({ relpath, bytes }) => ({ bytes, relpath: safeRelativePath(relpath, this.pathMode) }));
    const totals = measureUpload(batch, this.settings.limits);
    const dir = treePrefix(site, version, this.root);
    await this.publish(dir, () => mapLimit(batch, this.settings.parallel, file =>
      this.io.put(dir + file.relpath, file.bytes, { cache: true })));
    return totals;
  }

  async copyVersionTree(site: string, from: string, to: string, dest = site) {
    const source = treePrefix(site, from, this.root), target = treePrefix(dest, to, this.root);
    await this.publish(target, () => this.io.copyTree(source, target, path => safeRelativePath(path, this.pathMode)));
  }

  async listStoredVersions() {
    const versions = new Map<string, { siteId: string; versionId: string; newestMtime: number }>();
    for (const dir of this.settings.downloads ? ["sites/", "downloads/"] : ["sites/"]) {
      for await (const { key, modifiedAt } of this.io.scan(dir, "inventory")) {
        const [, siteId, versionId, file] = key.split("/", 4);
        if (!siteId || !versionId || file === undefined || versionId.toLowerCase() === DATA_GENERATIONS_DIR) continue;
        const id = siteId + "/" + versionId;
        if (modifiedAt > (versions.get(id)?.newestMtime ?? (this.settings.downloads ? 0 : -1))) {
          versions.set(id, { siteId, versionId, newestMtime: modifiedAt });
        }
      }
    }
    return [...versions.values()];
  }

  async removeVersion(site: string, version: string) {
    await this.io.remove(treePrefix(site, version, this.root));
    if (this.settings.downloads) await this.io.remove(treePrefix(site, version, "downloads"));
  }

  async removeSite(site: string) {
    await this.io.remove(sitePrefix(site, this.root));
    if (this.settings.downloads) await this.io.remove(sitePrefix(site, "downloads"));
    const images = thumbnails(this.io);
    for (const slot of [false, true, "legacy-data"] as const) await images.removeThumbnail(site, slot);
    await siteMedia(this.io).remove(site);
  }
}
