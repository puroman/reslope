import { dataPageWriteHeader } from "@reslope/contracts/artifact-data-http";
import type { ArtifactMetadata, PreviewAddress } from "@reslope/contracts/browser";
import { ACCOUNT_HEADER } from "@reslope/contracts/features";
import { launchUrl, lookupPath, parseLaunchUrl, readLaunchLookup } from "@reslope/contracts/launch";
import { AUTH_CHANGE_KEY, loginChangeMarker } from "@reslope/ui/account/session-change";

type Copy = { account: string; slug: string; versionId: string; binding: string; html: string; user?: string; checks?: string[]; write: boolean };
type Record = { session: string; disabled?: boolean; salt: Uint8Array<ArrayBuffer>; iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer };
const encoder = new TextEncoder();

async function derive(password: string, salt: Uint8Array<ArrayBuffer>) {
  if (password.trim().length < 12 || password.length > 256) throw new Error("Invalid passphrase length");
  const raw = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", iterations: 600000, hash: "SHA-256", salt }, raw,
    { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

const context = (address: string, session: string) => encoder.encode(JSON.stringify(["launch-v1", address, session]));

export async function lockCopy(copy: Copy, password: string, address: string, session: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await derive(password, salt);
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: context(address, session) },
    key, encoder.encode(JSON.stringify(copy)));
  return { session, salt, iv, ciphertext };
}

export async function unlockCopy(record: Record, password: string, address: string, session: string) {
  const key = await derive(password, record.salt);
  const bytes = await crypto.subtle.decrypt({ name: "AES-GCM", iv: record.iv, additionalData: context(address, session) }, key, record.ciphertext);
  return { copy: JSON.parse(new TextDecoder().decode(bytes)) as Copy, protection: { key, id: record.salt.join(".") } };
}

// The account marker changes on login or logout. A pending login has not been reconciled yet.
export function sessionMarker() {
  if (loginChangeMarker()) throw new Error("Account changed");
  return localStorage.getItem(AUTH_CHANGE_KEY) ?? "";
}

export function shortcut() {
  const target = parseLaunchUrl(location.origin + location.pathname + location.search);
  if (!target || window.top !== window) throw new Error("Invalid shortcut");
  return { target, address: launchUrl(target) };
}

export function savedCopy(address: string, value?: Record | "disable" | null) {
  return new Promise<Record | undefined>((resolve, reject) => {
    const open = indexedDB.open("reslope:launch", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("copies");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction("copies", value === undefined ? "readonly" : "readwrite");
      db.close();
      const store = tx.objectStore("copies");
      const read = store.get(address);
      if (value === null) store.delete(address);
      else if (value === "disable") read.onsuccess = () => {
        if (read.result) store.put({ ...read.result, disabled: true }, address);
      };
      else if (value) store.add(value, address);
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => resolve(read.result);
    };
  });
}

export function stripPreviewGrant(html: string, url: string, root: string) {
  const key = url.slice(root.length + 1, -1);
  if (!url.startsWith(root + "~") || !url.endsWith("/") || !/^v3\.[\w-]+$/.test(key)) throw new Error("Unexpected preview");
  return html.replaceAll(key, "");
}

/** Read only a freshly granted single-file preview. No session, write binding or database response enters the copy. */
export async function prepareCopy(artifact: ArtifactMetadata, password: string, observed: Set<string>) {
  const { target, address } = shortcut(), account = artifact.discussion?.userId, versionId = artifact.version.id;
  if (!account || artifact.discussion?.siteId !== target.id || artifact.kind !== "single") throw new Error("Unsupported shortcut");
  const marker = sessionMarker(), slug = artifact.slug, root = target.server + "/api/v1/artifacts/" + encodeURIComponent(slug);
  const options = { cache: "no-store", redirect: "error", credentials: "same-origin", signal: AbortSignal.timeout(20000) } as const;
  const headers = { [ACCOUNT_HEADER]: account, "content-type": "application/json" };
  async function get(url: string, data?: object) {
    const response = await fetch(url, { ...options, headers,
      ...(data && { method: "POST", body: JSON.stringify(data) }) });
    if (!response.ok || response.headers.get(ACCOUNT_HEADER) !== account) throw new Error("Access refused");
    return response;
  }
  const preview: PreviewAddress = await (await get(root + "/preview-address?v=" + encodeURIComponent(versionId))).json();
  if (preview.artifactId !== target.id || preview.versionId !== versionId || !preview.binding) throw new Error("Version changed");
  const base = target.server + "/api/preview/" + encodeURIComponent(slug);
  stripPreviewGrant("", preview.url, base);
  const response = await fetch(preview.url, { ...options, credentials: "omit" });
  if (!response.ok || !response.headers.get("content-type")?.startsWith("text/html") ||
      !response.headers.get("content-security-policy")?.startsWith("sandbox ")) throw new Error("Invalid preview");
  const html = stripPreviewGrant(await response.text(), preview.url, base);
  if (encoder.encode(html).length > 4 * 1024 * 1024) throw new Error("Preview too large");
  const version = "?version_id=" + encodeURIComponent(versionId);
  const user = preview.uses?.includes("user") ? (await (await get(root + "/data/runtime" + version, { action: "me" })).json())?.id : undefined;
  const write = !!preview.uses?.includes("db") && !!(await get(root + "/data" + version)).headers.get(dataPageWriteHeader);
  const checks: string[] = [];
  if (write && user) for (const path of observed) {
    if (!path.startsWith("data/users/" + user + "/private/")) continue;
    const reply = await get(root + "/data/runtime" + version, { action: "can", operation: "write", path });
    if (await reply.json() === true) checks.push(path);
  }
  const record = await lockCopy({ slug, account, versionId, binding: preview.binding, html, user, write, checks }, password, address, marker);
  const current = readLaunchLookup(await (await get(target.server + lookupPath(target))).json(), target);
  if (current?.versionId !== versionId || current.slug !== slug || marker !== sessionMarker() || document.hidden) throw new Error("Access changed");
  const worker = await navigator.serviceWorker.getRegistration(address);
  if (!worker?.active || worker.scope !== target.server + "/launch/") throw new Error("Offline reader unavailable");
  await savedCopy(address, record);
  return record;
}

/** This transport has no network path. A current-version probe always fails, so localSaves cannot send. */
export function offlineHost(copy: Copy) {
  const path = "/api/v1/artifacts/" + encodeURIComponent(copy.slug) + "/data";
  const version = "?version_id=" + encodeURIComponent(copy.versionId);
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    if (input === path + version && copy.write) return Response.json({}, { headers: { [dataPageWriteHeader]: "local-only" } });
    if (input === path + "/runtime" + version && typeof init?.body === "string") {
      const action = JSON.parse(init.body);
      if (action.action === "permissions") return Response.json(copy.user ? { user: "granted" } : {});
      if (action.action === "me" && copy.user) return Response.json({ id: copy.user });
      if (action.action === "can") return Response.json(copy.write && action.operation === "write" && !!copy.checks?.includes(action.path));
    }
    throw new Error("Offline");
  };
}
