import { dataGenerationFilename, safeRelativePath, snapshotName, snapshots } from "./paths";
import type { Entry, Objects } from "./objects";

type Files = Pick<Objects, "get" | "put" | "remove">;

export function attachments(io: Files) {
  const root = "comment-attachments/";
  const key = (id: string) => root + safeRelativePath(id);
  return {
    async writeCommentAttachment(id: string, bytes: Uint8Array, mime: "image/jpeg" | "image/png") {
      await io.put(key(id), bytes, { mime });
    },
    async readCommentAttachment(id: string) { return (await io.get(key(id), { root })).bytes; },
    async removeCommentAttachment(id: string) { await io.remove(key(id)); },
  };
}

export function thumbnails(io: Files) {
  const root = (data: boolean | "legacy-data") => data === "legacy-data" ? "thumbnails/data/" : data ? "thumbnails/data-v2/" : "thumbnails/";
  const key = (site: string, data: boolean | "legacy-data") => root(data) + safeRelativePath(site);
  return {
    async readThumbnail(site: string, data = false) { return (await io.get(key(site, data), { root: root(data) })).bytes; },
    async writeThumbnail(site: string, bytes: Uint8Array, mime: string, data = false) {
      await io.put(key(site, data), bytes, { mime, private: data });
    },
    async removeThumbnail(site: string, data: boolean | "legacy-data" = false) { await io.remove(key(site, data)); },
  };
}

export function generations(io: Files & Pick<Objects, "scan" | "missing">) {
  return {
    async writeDataGeneration(site: string, key: string, bytes: Uint8Array) {
      dataGenerationFilename(site, key);
      await io.put(key, bytes, { immutable: true, mime: "application/octet-stream" });
    },
    async readDataGeneration(site: string, key: string) {
      dataGenerationFilename(site, key);
      try {
        return (await io.get(key, { root: snapshots(site), immutable: true })).bytes;
      } catch (error) {
        if (io.missing(error)) return null;
        throw error;
      }
    },
    async listDataGenerations(site: string) {
      const dir = snapshots(site), found: Entry[] = [];
      for await (const item of io.scan(dir, "immutable")) {
        if (item.key.startsWith(dir) && snapshotName(item.key.substring(dir.length))) found.push(item);
      }
      return found.sort((a, b) => a.key === b.key ? 0 : a.key < b.key ? -1 : 1);
    },
    async removeDataGeneration(site: string, key: string) {
      dataGenerationFilename(site, key);
      try { await io.remove(key, true); }
      catch (error) { if (!io.missing(error)) throw error; }
    },
  };
}

export type Generations = ReturnType<typeof generations>;
