import { IDBFactory } from "fake-indexeddb";
import { expect, it, vi } from "vitest";
import { linkStore, wearableClient, type LinkedFile } from "../apps/web/src/wearables/connection";

const viewer = "u_abcdefghijklmnopqrstuv";
const path = "data/users/" + viewer + "/wearables";
const link = "11111111-2222-4333-8444-555555555555";
const scope = { basePath: "/team", siteId: "site_id", account: "alice", slug: "cup", versionId: "v1" };
const state = { link, activities: [] };
const handle = { kind: "file", name: "private.xml" } as LinkedFile;

it("reopens only a matching local file and drops a disconnected or replaced link", async () => {
  const storage = new IDBFactory();
  const local = (overrides = {}) => linkStore(storage, { ...scope, ...overrides }, path);
  await local().set(link, handle);
  for (const other of [{ account: "bob" }, { siteId: "other" }, { basePath: "/other" }]) {
    expect(await local(other).get(link)).toBeNull();
  }
  expect(await local({ versionId: "v2" }).get(link)).toEqual(handle);
  expect(await local().get(null)).toBeNull();
  expect(await local().get(link)).toBeNull();
  await local().set(link, handle);
  expect(await local().get("replacement")).toBeNull();
  expect(await local().get(link)).toBeNull();
});

function fixture() {
  let version = 7, writable = true;
  const calls: { route: string; body: Record<string, unknown> }[] = [];
  const request = vi.fn(async (route: string, init: RequestInit) => {
    expect(new Headers(init.headers).get("reslope-account")).toBe("alice");
    expect(route).toMatch(/^\/api\/v1\/artifacts\/cup\/data\/(runtime|read|write)\?version_id=v1$/);
    const body = JSON.parse(String(init.body));
    calls.push({ route, body });
    if (body.action === "me") return Response.json({ id: viewer });
    if (body.action === "can") return Response.json(writable);
    if (body.action === "get") return Response.json({ document: { path, version, data: state } });
    if (body.if_version !== version) return new Response(null, { status: 409 });
    return Response.json({ writes: [{ path, version: ++version }] });
  });
  const client = wearableClient(scope, request as unknown as typeof fetch);
  return { calls, client, change: () => version++, deny: () => { writable = false; } };
}

it("checks identity, permissions and version before refresh or disconnect, with no handle or raw file in the write", async () => {
  const { calls, client } = fixture();
  const saved = await client.load();
  expect(saved).toEqual({ path, version: 7, data: state });
  expect(calls.map(c => c.body.action)).toEqual(["me", "can", "can", "get"]);
  expect(await client.save(saved, state)).toEqual(saved);
  expect(calls).toHaveLength(4);
  const cleared = { link: null, activities: [] };
  expect(await client.save(saved, cleared)).toEqual({ path, version: 8, data: cleared });
  expect(calls.at(-1)?.body).toEqual({ action: "set", path, if_version: 7, data: cleared });
});

it("blocks stale refreshes before opening the file and refuses stale writes without retrying over a disconnect", async () => {
  const { calls, client, change, deny } = fixture();
  const saved = await client.load();
  change();
  const getFile = vi.fn();
  const local = { getFile, requestPermission: async () => "granted" } as unknown as LinkedFile;
  await expect(client.refresh(saved, local)).rejects.toThrow();
  expect(getFile).not.toHaveBeenCalled();
  await expect(client.save(saved, { activities: [], link: null })).rejects.toThrow();
  expect(calls.filter(call => call.body.action === "set")).toHaveLength(1);
  deny();
  await expect(client.load()).rejects.toThrow();
});
