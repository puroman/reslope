import { DATA_RECEIPT_WINDOW_MS, validateDocumentBody, type JsonObject } from "@reslope/contracts/artifact-data";
import { dataRuntimeProtocol, type RuntimeRpcError } from "@reslope/contracts/artifact-data-runtime";
import type { SiteRequest } from "./artifact-runtime/calls";
import { accessLost, errors, onlyFields, writeRequest, writeResult, type Fields, type SiteReply, type WriteTarget } from "./artifact-runtime/messages";

export type SaveState = "pending" | "synced" | "conflict" | "blocked";
type Scope = { basePath: string; account: string; siteId: string; versionId: string };
export type SaveProtection = { key: CryptoKey; id: string };
type Host = {
  protection?: SaveProtection;
  storage: IDBFactory;
  site: (input: SiteRequest) => Promise<SiteReply | null>;
  binding: () => string | undefined;
  changed: (state: SaveState | undefined) => void;
  showWrite: (targets: WriteTarget[]) => Promise<void>;
};
type Entry = { versionId: string; body: string; state: SaveState; attempted?: number; digest: string };
type Bucket = { drafts: Map<string, string>; entries: Map<string, Entry> };
const pending = { code: -32000, message: "Saved on this device. Waiting for confirmation.", data: { code: "pending" } };
const statuses = ["pending", "blocked", "conflict"] as const;
const validKey = new RegExp("^" + dataRuntimeProtocol.operationKeyPattern + "$");
const encoder = new TextEncoder();

/** Serialize edits across tabs. Wait for the commit, including quota checks, before reporting local success. */
function transaction<T>(storage: IDBFactory, key: string[], edit: (value: unknown, put: (value: unknown) => void) => T, write: boolean) {
  return new Promise<T>((resolve, reject) => {
    const opening = storage.open("reslope:artifact-saves", 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore("accounts");
    opening.onerror = () => reject(errors.unavailable);
    opening.onsuccess = () => {
      const db = opening.result;
      const tx = db.transaction("accounts", write ? "readwrite" : "readonly");
      db.close();
      const store = tx.objectStore("accounts");
      const read = store.get(key);
      let result: T;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error?.name === "QuotaExceededError" ? errors.quota : errors.unavailable);
      read.onsuccess = () => {
        try { result = edit(read.result, value => { if (value === undefined) store.delete(key); else store.put(value, key); }); }
        catch (error) { reject(error); tx.abort(); }
      };
    };
  });
}

export function removeProtectedSaves(storage: IDBFactory, id: string) {
  return transaction(storage, ["protected", id], (_, put) => put(undefined), true);
}

type Sealed = { iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer };

/** WebCrypto runs outside the IDB transaction. Compare the nonce at commit so two tabs cannot overwrite each other. */
async function protectedChange<T>(storage: IDBFactory, partition: string[], { key, id }: SaveProtection, edit: (bucket: Bucket) => T, write: boolean) {
  const index = ["protected", id], additionalData = encoder.encode(JSON.stringify([...partition, id]));
  for (let attempt = 0; attempt < 8; attempt++) {
    const old = await transaction(storage, index, value => value as Sealed | undefined, false);
    const bytes = old && await crypto.subtle.decrypt({ name: "AES-GCM", iv: old.iv, additionalData }, key, old.ciphertext);
    const data = bytes && JSON.parse(new TextDecoder().decode(bytes));
    const bucket: Bucket = { drafts: new Map(data?.drafts), entries: new Map(data?.entries) };
    const result = edit(bucket);
    if (!write) return result;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plaintext = encoder.encode(JSON.stringify({ drafts: [...bucket.drafts], entries: [...bucket.entries] }));
    const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData }, key, plaintext);
    const committed = await transaction(storage, index, (current, put) => {
      if ((current as Sealed | undefined)?.iv.toString() !== old?.iv.toString()) return false;
      put({ iv, ciphertext });
      return true;
    }, true);
    if (committed) return result;
  }
  throw errors.unavailable;
}

function expired({ attempted }: Entry) {
  return attempted !== undefined && (Date.now() < attempted || Date.now() - attempted >= DATA_RECEIPT_WINDOW_MS);
}

/** Only the reader chooses the account, instance, artifact and served version. No cookies or write grants are stored. */
export function localSaves(scope: Scope, host: Host) {
  const partition = [scope.basePath, scope.account, scope.siteId];
  function change<T>(edit: (bucket: Bucket) => T, write = true) {
    function apply(bucket: Bucket) {
      for (const [id, entry] of bucket.entries) {
        if (entry.state === "synced" && expired(entry)) bucket.entries.delete(id);
      }
      const result = edit(bucket);
      if (write) {
        const sizes = [...bucket.entries.values()].map(entry => entry.body).concat([...bucket.drafts.values()]);
        if (bucket.drafts.size > 16 || bucket.entries.size > 512 ||
            sizes.reduce((sum, value) => sum + encoder.encode(value).length, 0) > 4 * 1024 * 1024) throw errors.quota;
      }
      return result;
    }
    if (host.protection) return protectedChange(host.storage, partition, host.protection, apply, write);
    return transaction(host.storage, partition, (value, put) => {
      const bucket = (value ?? { drafts: new Map(), entries: new Map() }) as Bucket;
      const result = apply(bucket);
      if (write) put(bucket);
      return result;
    }, write);
  }
  const controller = new AbortController();
  const { signal } = controller;
  let running: Promise<void> | undefined;

  async function report(synced = false) {
    const state = await change(({ entries }) => statuses.find(value => [...entries.values()].some(entry => entry.state === value)), false);
    if (!signal.aborted) host.changed(state ?? (synced ? "synced" : undefined));
  }

  async function send(key: string, entry: Entry): Promise<SaveState> {
    if (entry.versionId !== scope.versionId || expired(entry)) return "conflict";
    const input = writeRequest(JSON.parse(entry.body));
    if (input.error || input.action !== "batch") return "conflict";
    // Ask for the current version without a version override. The server binds its answer to the site and person too.
    const grant = await host.site({ path: "", current: true, headersOnly: true, signal });
    if (signal.aborted || !grant || grant.status === 429 || grant.status >= 500) return "pending";
    if (grant.status !== 200 || !grant.writeBinding || !host.binding()) return "blocked";
    if (grant.writeBinding !== host.binding()) return "conflict";
    // The server only remembers a receipt for a day. Start that clock before the first possible submission.
    const allowed = await change(({ entries }) => {
      const live = entries.get(key);
      if (live?.digest !== entry.digest || live.state !== "pending" || expired(live)) return false;
      live.attempted ??= Date.now();
      return true;
    });
    if (!allowed || signal.aborted || grant.writeBinding !== host.binding()) return "pending";
    const reply = await host.site({ path: "/write", body: entry.body, write: { key, binding: grant.writeBinding }, signal });
    if (!reply || reply.status >= 500 || reply.status === 429 || reply.status === 408) return "pending";
    if (accessLost(reply)) return "blocked";
    if (writeResult(input.action, input.targets, reply) !== true) return reply.status === 200 ? "pending" : "conflict";
    if (!signal.aborted) await host.showWrite(input.targets);
    return "synced";
  }

  async function drain() {
    let synced = false;
    for (;;) {
      if (signal.aborted || !host.binding()) return;
      const next = await change(({ entries }) => [...entries].find(([, entry]) => entry.state === "pending"), false);
      if (!next) break;
      const [key, entry] = next;
      const state = await send(key, entry);
      if (state === "pending") break;
      await change(({ entries }) => {
        const live = entries.get(key);
        if (live?.digest !== entry.digest || live.state === "synced") return;
        live.state = state;
        if (state === "synced") live.body = "";
      });
      synced ||= state === "synced";
      if (state === "blocked") break;
    }
    await report(synced);
  }

  function resume() {
    return running ??= drain().finally(() => { running = undefined; });
  }

  const status = (key: string) => change(({ entries }) => entries.get(key)?.state ?? null, false);

  async function write(key: string, body: string): Promise<RuntimeRpcError | undefined> {
    const digest = crypto.subtle ? Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(body)))).join(".") : "";
    const accepted = await change(({ entries }) => {
      const prior = entries.get(key);
      if (prior) return prior.body ? prior.body === body : !!digest && prior.digest === digest;
      entries.set(key, { body, digest, state: "pending", versionId: scope.versionId });
      return true;
    });
    if (!accepted) return errors.conflict;
    await report();
    await resume();
    const state = await status(key);
    if (state === "synced") return;
    return state === "pending" ? pending : state === "blocked" ? errors.notGranted : errors.conflict;
  }

  async function retry(id?: string) {
    await change(({ entries }) => {
      for (const [key, entry] of entries) {
        if ((!id || key === id) && entry.state === "blocked") entry.state = "pending";
      }
    });
    await resume();
  }

  function conflicts() {
    return change(({ entries }) => [...entries].filter(([, entry]) => entry.state === "conflict")
      .map(([key, entry]) => ({ operationKey: key.slice(5), versionId: entry.versionId, ...JSON.parse(entry.body) })), false);
  }

  async function call(params: Fields): Promise<JsonObject | SaveState | null | true> {
    const { key, action, data } = params;
    if (typeof key !== "string" || !validKey.test(key) ||
        !onlyFields(params, action === "saveDraft" ? ["key", "action", "data"] : ["key", "action"])) throw errors.invalid;
    const id = "page:" + key;
    switch (action) {
      case "saveDraft": {
        let json: string;
        try { json = validateDocumentBody(data).json; }
        catch (error) { throw error instanceof RangeError ? errors.quota : errors.invalid; }
        await change(({ drafts }) => drafts.set(key, json));
        return true;
      }
      case "getDraft": return change(({ drafts }) => JSON.parse(drafts.get(key) ?? "null"), false);
      case "clearDraft": await change(({ drafts }) => drafts.delete(key)); return true;
      case "status": return status(id);
      case "getPending": return change(({ entries }) => JSON.parse(entries.get(id)?.body || "null"), false);
      case "retry":
        await retry(id);
        return status(id);
      case "resolve":
        await change(({ entries }) => {
          if (entries.get(id)?.state !== "conflict") throw errors.invalid;
          entries.delete(id);
        });
        await report();
        return true;
      default: throw errors.invalid;
    }
  }

  return { call, write, resume, retry, conflicts, dispose: () => controller.abort() };
}
