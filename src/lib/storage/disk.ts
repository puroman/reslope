import { createReadStream, createWriteStream } from "node:fs";
import { cp, link, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { ReadableStream as NodeStream } from "node:stream/web";
import { pipeline } from "node:stream/promises";
import { StorageError, UnsafeObjectPath, type Objects, type PathKind, type ReadOptions, type WriteOptions } from "./rules/objects";

export class Disk implements Objects {
  constructor(private base: string) {}

  missing(error: unknown) { return (error as NodeJS.ErrnoException)?.code === "ENOENT"; }

  private location(key: string) {
    const file = resolve(this.base, key);
    if (!file.startsWith(resolve(this.base) + sep)) throw new UnsafeObjectPath("path escapes root");
    return file;
  }

  // Neither parent of a private snapshot may be a link, even when removing it.
  private async directory(dir: string, create = false) {
    const parent = dirname(dir);
    if (create) await mkdir(parent, { recursive: true });
    if (!(await lstat(parent)).isDirectory()) throw new StorageError("invalid site directory");
    if (create) await mkdir(dir, { recursive: true, mode: 0o700 });
    if (!(await lstat(dir)).isDirectory()) throw new StorageError("invalid data generation directory");
  }

  async get(key: string, { root, immutable, range }: ReadOptions) {
    const file = this.location(key);
    if (immutable) await this.directory(dirname(file));
    const info = await lstat(file);
    if (immutable && !info.isFile()) throw new StorageError("invalid data generation file");
    if (info.isSymbolicLink()) throw new UnsafeObjectPath("symbolic links are not served");
    const base = await realpath(this.location(root));
    if (!(await realpath(file)).startsWith(base + sep)) throw new UnsafeObjectPath("path escapes root");
    if (!range) return { bytes: await readFile(file), total: info.size };
    const [start, end] = range;
    const chunks = await createReadStream(file, { start, end }).toArray();
    return { bytes: Buffer.concat(chunks), total: info.size };
  }

  async put(key: string, body: Uint8Array | ReadableStream<Uint8Array>, options: WriteOptions = {}) {
    const file = this.location(key), dir = dirname(file);
    if (options.immutable) {
      await this.directory(dir, true);
      const stage = await mkdtemp(join(dir, ".write-"));
      try {
        const temp = join(stage, "snapshot");
        if (!(body instanceof Uint8Array)) throw new StorageError();
        await writeFile(temp, body, { flush: true, mode: 0o600 });
        await link(temp, file);
      } finally {
        await rm(stage, { force: true, recursive: true }).catch(error => console.error("[storage] Could not remove staging files", error));
      }
    } else if (body instanceof Uint8Array) {
      await mkdir(dir, { recursive: true });
      await writeFile(file, body);
    } else {
      if (!options.staging) throw new StorageError();
      const stage = this.location(options.staging), temp = join(stage, "file");
      await mkdir(stage, { recursive: true });
      try {
        await pipeline(body as NodeStream<Uint8Array>, createWriteStream(temp));
        await mkdir(dir, { recursive: true });
        await rename(temp, file);
      } finally {
        await rm(stage, { force: true, recursive: true }).catch(() => {});
      }
    }
  }

  async inspect(key: string) {
    const info = await stat(this.location(key)).catch(() => null);
    const kind: PathKind = info?.isDirectory() ? "directory" : info?.isFile() ? "file" : "missing";
    return { kind, size: info?.isFile() ? info.size : null } as const;
  }

  async *scan(prefix: string, scope?: "inventory" | "immutable" | "names") {
    const dir = this.location(prefix);
    if (scope === "inventory") {
      const folders = async (path: string) => (await readdir(path, { withFileTypes: true }).catch(() => [])).filter(d => d.isDirectory());
      for (const parent of await folders(dir)) {
        for (const child of await folders(join(dir, parent.name))) {
          const key = prefix + parent.name + "/" + child.name + "/";
          const info = await stat(this.location(key)).catch(() => null);
          yield { key, byteSize: 0, modifiedAt: info?.mtimeMs ?? 0 };
        }
      }
      return;
    }
    try {
      if (scope === "immutable") await this.directory(dir);
      for (const item of await readdir(dir, { recursive: scope !== "immutable", withFileTypes: true })) {
        if (!item.isFile()) continue;
        const path = join(item.parentPath, item.name), key = prefix + relative(dir, path).split(sep).join("/");
        const info = scope === "names" ? null : await lstat(path).catch(error => {
          if (scope !== "immutable" || !this.missing(error)) throw error;
        });
        if (scope === "names" || info?.isFile()) yield { key, byteSize: info?.size ?? 0, modifiedAt: info?.mtimeMs ?? 0 };
      }
    } catch (error) {
      if (scope !== "names" && !(scope === "immutable" && this.missing(error))) throw error;
    }
  }

  async copyTree(source: string, target: string) {
    const dest = this.location(target);
    await mkdir(dirname(dest), { recursive: true });
    await cp(this.location(source), dest, { recursive: true });
  }

  async remove(key: string, immutable = false) {
    const file = this.location(key), recursive = key.endsWith("/");
    if (immutable) await this.directory(dirname(file));
    await rm(file, { recursive, force: true });
    if (recursive && dirname(dirname(file)) !== resolve(this.base)) await rmdir(dirname(file)).catch(() => {});
  }
}
