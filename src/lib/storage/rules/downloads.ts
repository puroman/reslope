import { Versions, type Settings } from "./versions";
import { treePrefix } from "./paths";
import type { Objects } from "./objects";

interface Remote extends Objects {
  sign(key: string, name: string, type: string): Promise<string>;
  copy(from: string, to: string): Promise<void>;
  hash(key: string): Promise<{ digest: string; size: number }>;
}

export class RemoteVersions extends Versions {
  constructor(readonly bucket: Remote, settings: Settings, root?: string) {
    super(bucket, settings, root);
  }

  async downloadUrl(site: string, version: string, path: string, name: string, mime: string) {
    return this.bucket.sign(this.key(site, version, path), name, mime);
  }

  async exportDownloadUrl(site: string, version: string, name: string, build: () => Promise<Uint8Array>) {
    const key = treePrefix(site, version, "downloads") + "source.zip", mime = "application/zip";
    if ((await this.bucket.inspect(key)).kind === "missing") await this.bucket.put(key, await build(), { mime });
    return this.bucket.sign(key, name, mime);
  }

  async *storedContentKeys() {
    const prefix = this.root + "/";
    for await (const item of this.bucket.scan(prefix)) {
      const parts = item.key.substring(prefix.length).split("/");
      const [site, kind, digest] = parts;
      if (parts.length === 3 && site && item.modifiedAt && ["blobs", "packs"].includes(kind) && /^[a-f0-9]{64}$/.test(digest)) {
        yield { site, kind, digest, modified: item.modifiedAt };
      }
    }
  }

  async deleteFile(site: string, version: string, path: string) {
    await this.bucket.remove(this.key(site, version, path));
  }

  async removeSourceTree(site: string, version: string) {
    await this.bucket.remove(treePrefix(site, version, this.root));
  }

  async hashFile(site: string, version: string, path: string) {
    return this.bucket.hash(this.key(site, version, path));
  }

  async copyObjectFrom(source: RemoteVersions, site: string, version: string, path: string, dest: string, to: string, name: string) {
    await this.bucket.copy(source.key(site, version, path), this.key(dest, to, name));
  }
}
