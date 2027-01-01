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

/** The media objects of sites. Each has a folder of its own with the file and its smaller versions, and none is ever written twice. */
export function siteMedia(io: Files & Pick<Objects, "scan">) {
  const folder = (site: string, media?: string) => `site-media/${safeRelativePath(site)}/` + (media ? safeRelativePath(media) + "/" : "");
  return {
    async write(site: string, media: string, name: string, bytes: Uint8Array, mime: string) { await io.put(folder(site, media) + safeRelativePath(name), bytes, { mime, private: true }); },
    read: (site: string, media: string, name: string, range?: [number, number]) => io.get(folder(site, media) + safeRelativePath(name), { root: folder(site), range }),
    remove: (site: string, media?: string) => io.remove(folder(site, media)),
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
