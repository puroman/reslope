import { beforeEach, expect, it, vi } from "vitest";
import { forgetRecent, updateRecent } from "@reslope/ui/feed/recent-store";

const storage = vi.hoisted(() => ({
  readLocal: vi.fn<(key: string) => string | null>(),
  writeLocal: vi.fn<(key: string, value: string) => boolean>(),
}));
vi.mock("@reslope/ui/local-store", () => storage);

const key = "sites:recent:v1";
const empty = '{"v":1,"items":[]}';

beforeEach(() => {
  storage.readLocal.mockReset().mockReturnValue(null);
  storage.writeLocal.mockReset().mockReturnValue(true);
  return () => { vi.unstubAllGlobals(); };
});

function browserLock() {
  const request = vi.fn(async (_key: string, run: () => void) => run());
  vi.stubGlobal("navigator", { locks: { request } });
  return request;
}

it("saves once without the lock when the browser refuses to grant it", async () => {
  const request = browserLock().mockRejectedValue(new DOMException("Disabled", "SecurityError"));
  await updateRecent(rows => rows);
  expect(request).toHaveBeenCalledExactlyOnceWith(key, expect.any(Function));
  expect(storage.readLocal).toHaveBeenCalledExactlyOnceWith(key);
  expect(storage.writeLocal).toHaveBeenCalledExactlyOnceWith(key, empty);
});

it("returns an edit error to the caller without running the edit a second time", async () => {
  browserLock();
  const edit = vi.fn(() => { throw new Error("Invalid transformation"); });
  await expect(updateRecent(edit)).rejects.toThrow("Invalid transformation");
  expect(edit).toHaveBeenCalledExactlyOnceWith([]);
  expect(storage.writeLocal).not.toHaveBeenCalled();
});

it("leaves a rejected save to the storage adapter", async () => {
  browserLock();
  storage.writeLocal.mockReturnValue(false);
  await updateRecent(rows => rows);
  expect(storage.writeLocal).toHaveBeenCalledExactlyOnceWith(key, empty);
});

it("without a lock service, forgetting one page retains the other tab's visits", async () => {
  vi.stubGlobal("navigator", {});
  const keep = { slug: "map", title: "Stations", visitedAt: 7, kind: "single", entry: "index.html",
    versionCount: 1, createdAt: 5, updatedAt: 6 };
  storage.readLocal.mockReturnValue(JSON.stringify({ v: 1, items: [{ slug: "notes" }, keep] }));
  await forgetRecent("notes");
  expect(storage.readLocal).toHaveBeenCalledExactlyOnceWith(key);
  expect(storage.writeLocal).toHaveBeenCalledOnce();
  const [destination, payload] = storage.writeLocal.mock.calls[0];
  expect(destination).toBe(key);
  expect(JSON.parse(payload)).toEqual({ v: 1, items: [keep] });
});
