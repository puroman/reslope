import { IDBFactory } from "fake-indexeddb";
import { expect, it, vi } from "vitest";
import { lockCopy, unlockCopy, offlineHost, stripPreviewGrant } from "../apps/web/src/launch-copy";
import { localSaves, removeProtectedSaves } from "../packages/artifact-host/src/local-saves";
import { dataPageWriteHeader } from "@reslope/contracts/artifact-data-http";

const address = "https://example.org/team/launch/club/" + "a".repeat(64);
const copy = { account: "alice", slug: "club", versionId: "v1", binding: "reader", html: "private workout", user: "opaque", write: true };
const password = "long secret phrase";

it("requires the passphrase and the original shortcut and session to open a sealed app", async () => {
  const record = await lockCopy(copy, password, address, "session");
  expect(JSON.stringify(record)).not.toContain("private");
  expect((await unlockCopy(record, password, address, "session")).copy).toEqual(copy);
  for (const [phrase, url, session] of [
    ["wrong secret phrase", address, "session"], [password, address.replace("/team/", "/other/"), "session"],
    [password, address.replace(/a$/, "b"), "session"], [password, address, "different"],
  ]) await expect(unlockCopy(record, phrase, url, session)).rejects.toBeDefined();
  await expect(lockCopy(copy, "short", address, "session")).rejects.toBeDefined();
});

it("strips every copy of the live preview key and rejects a different origin or app", () => {
  const root = "https://example.org/team/api/preview/club";
  const url = root + "~v3.secret/";
  const page = '<base href="/team/api/preview/club~v3.secret/"><script>const base = "v3.secret"</script>';
  expect(stripPreviewGrant(page, url, root)).not.toContain("v3.secret");
  expect(() => stripPreviewGrant(page, url, root + "-other")).toThrow();
  expect(() => stripPreviewGrant(page, url.replace("example.org", "bad.example"), root)).toThrow();
});

it("offline discovery only offers the saved identity and local writes, never a current write grant", async () => {
  const path = "data/users/opaque/private/logs/check";
  const host = offlineHost({ ...copy, checks: [path] });
  const url = "/api/v1/artifacts/club/data";
  const ask = async (action: object) => (await host(url + "/runtime?version_id=v1", { body: JSON.stringify(action) })).json();
  expect(await ask({ action: "me" })).toEqual({ id: "opaque" });
  expect(await ask({ action: "permissions" })).toEqual({ user: "granted" });
  expect(await ask({ action: "can", operation: "write", path })).toBe(true);
  expect(await ask({ action: "can", operation: "write", path: path.replace("opaque", "bob") })).toBe(false);
  expect(await ask({ action: "can", operation: "read", path })).toBe(false);
  expect((await host(url + "?version_id=v1")).headers.has(dataPageWriteHeader)).toBe(true);
  await expect(host(url)).rejects.toBeDefined();
  await expect(host(url + "/write?version_id=v1")).rejects.toBeDefined();
  await expect(offlineHost({ ...copy, write: false })(url + "?version_id=v1")).rejects.toBeDefined();
});

it("keeps protected drafts and pending batches encrypted until an unlocked matching reader resumes", async () => {
  const storage = new IDBFactory(), scope = { basePath: "/team", siteId: "club", account: "alice", versionId: "v1" };
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const grant = { status: 200, writeBinding: "live", dbDisabled: false, retryDelay: 0 };
  const site = vi.fn(async () => grant);
  const host = { storage, changed() {}, binding: () => undefined, site, showWrite: async () => {}, protection: { key, id: "salt" } };
  const offline = localSaves(scope, host);
  await offline.call({ action: "saveDraft", key: "activity", data: { note: "private" } });
  const body = JSON.stringify({ action: "batch", writes: [{ action: "set", path: "runs/one", data: { note: "private" } }] });
  await offline.write("page:run", body);
  expect(site).not.toHaveBeenCalled();
  const rows = await new Promise<unknown[]>((resolve, reject) => {
    const open = storage.open("reslope:artifact-saves");
    open.onsuccess = () => {
      const read = open.result.transaction("accounts").objectStore("accounts").getAll();
      read.onsuccess = () => resolve(read.result);
      read.onerror = () => reject(read.error);
    };
  });
  expect(rows[0]).toMatchObject({ ciphertext: expect.anything() });
  expect(JSON.stringify(rows)).not.toContain("private");
  const get = { action: "getDraft", key: "activity" };
  await expect(localSaves({ ...scope, account: "bob" }, host).call(get)).rejects.toBeDefined();
  expect(await localSaves(scope, { ...host, protection: undefined }).call(get)).toBeNull();
  const online = localSaves(scope, { ...host, binding: () => "live" });
  expect(await online.call(get)).toEqual({ note: "private" });
  await online.resume();
  expect(site).toHaveBeenCalledWith(expect.objectContaining({ body, write: { key: "page:run", binding: "live" } }));
  await removeProtectedSaves(storage, host.protection.id);
  expect(await online.call(get)).toBeNull();
});
