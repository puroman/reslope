import type { ArtifactDataGet, ArtifactDataWrite } from "@reslope/contracts/artifact-data-http";
import { ACCOUNT_HEADER } from "@reslope/contracts/features";
import { readWearables, wearablePath, type Wearables } from "./model";

export type Scope = { basePath: string; siteId: string; account: string; slug: string; versionId: string };
export type Saved = { path: string; version?: number; data: Wearables };
export type LinkedFile = FileSystemFileHandle & { requestPermission(options: { mode: "read" }): Promise<PermissionState> };
type Picker = (options: { multiple: false; types: { accept: Record<string, string[]> }[] }) => Promise<LinkedFile[]>;

export function filePicker() {
  const pick = (window as Window & { showOpenFilePicker?: Picker }).showOpenFilePicker;
  return pick && (() => pick.call(window, { multiple: false, types: [{ accept: { "application/xml": [".xml"], "text/csv": [".csv"] } }] }));
}

/** A file handle never crosses the network or enters the artifact frame. A replaced link expires even on other devices. */
export function linkStore(storage: IDBFactory, scope: Scope, path: string) {
  const key = [scope.basePath, scope.siteId, scope.account, path];
  function transaction(link: string | null, file?: LinkedFile): Promise<LinkedFile | null> {
    return new Promise((resolve, reject) => {
      const open = storage.open("reslope-wearable-files", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("links");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        let handle: LinkedFile | null = null;
        try {
          const tx = db.transaction("links", "readwrite");
          tx.oncomplete = () => resolve(handle);
          tx.onabort = () => reject(tx.error);
          const store = tx.objectStore("links");
          if (file) store.put({ link, file }, key);
          else {
            const read = store.get(key);
            read.onsuccess = () => {
              if (link && read.result?.link === link) handle = read.result.file;
              else if (read.result) store.delete(key);
            };
          }
        } catch (error) { reject(error); }
        finally { db.close(); }
      };
    });
  }
  return {
    get: (link: string | null) => transaction(link),
    set: (link: string, file: LinkedFile) => transaction(link, file),
  };
}

export class AccessDenied extends Error {}
export class Changed extends Error {}

export function wearableClient({ slug, versionId, account }: Scope, request: typeof fetch) {
  async function post<T>(route: string, body: unknown, signal?: AbortSignal): Promise<T> {
    const url = `/api/v1/artifacts/${encodeURIComponent(slug)}/data/${route}?${new URLSearchParams({ version_id: versionId })}`;
    const response = await request(url, {
      method: "POST", cache: "no-store", credentials: "same-origin", redirect: "error", signal,
      headers: { "content-type": "application/json", [ACCOUNT_HEADER]: account }, body: JSON.stringify(body),
    });
    if ([401, 403, 404].includes(response.status)) throw new AccessDenied();
    if (response.status === 409 || (response.status === 400 && route === "write")) throw new Changed();
    if (!response.ok) throw new Error("Wearable data unavailable.");
    return response.json();
  }

  async function load(signal?: AbortSignal): Promise<Saved> {
    const me = await post<{ id: string } | null>("runtime", { action: "me" }, signal);
    if (!me?.id) throw new AccessDenied();
    const path = wearablePath(me.id);
    const allowed = await Promise.all(["read", "write"].map(operation =>
      post<boolean>("runtime", { action: "can", operation, path }, signal)));
    if (!allowed.every(value => value === true)) throw new AccessDenied();
    const { document } = await post<ArtifactDataGet>("read", { action: "get", path }, signal);
    if (document === null) return { path, data: { link: null, activities: [] } };
    if (document.path !== path || !Number.isSafeInteger(document.version) || document.version <= 0) throw new Changed();
    return { path, version: document.version, data: readWearables(document.data) };
  }

  return {
    load,
    async refresh(saved: Saved, handle: LinkedFile, signal?: AbortSignal) {
      const current = await load(signal);
      if (!saved.data.link || current.path !== saved.path || current.version !== saved.version ||
        current.data.link !== saved.data.link) throw new Changed();
      if (await handle.requestPermission({ mode: "read" }) !== "granted") throw new Error("File permission denied.");
      signal?.throwIfAborted();
      return handle.getFile();
    },
    async save(saved: Saved, data: Wearables, signal?: AbortSignal): Promise<Saved> {
      data = readWearables(data);
      if (JSON.stringify(data) === JSON.stringify(saved.data)) return saved;
      const { path } = saved;
      const { writes } = await post<ArtifactDataWrite>("write", {
        action: "set", path, if_version: saved.version, data,
      }, signal);
      const result = writes.find(entry => entry.path === path);
      if (!result?.version) throw new Changed();
      return { path, version: result.version, data };
    },
  };
}
