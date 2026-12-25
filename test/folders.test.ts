import { expect, it, afterEach, vi } from "vitest";
import {
  assignSite, createFolder, deleteFolder, FOLDERS_KEY, MAX_FOLDER_NAME, MAX_FOLDERS, newFolderId,
  normalizeFolderName, parseFolders, renameFolder, serializeFolders, type FolderState,
} from "@reslope/contracts/folders";
import { readLocal, writeLocal } from "@reslope/ui/local-store";

const empty = (): FolderState => ({ folders: [], assign: {} });
function shelf() {
  const first = createFolder(empty(), "工作", "f_work", 1);
  return assignSite(createFolder(first, "玩具", "f_toy", 2), "alpha", "f_work");
}

it.each([
  ["工作", 100, "工作"], ["  我的  草稿 \n", 0, "我的 草稿"],
  ["长".repeat(MAX_FOLDER_NAME + 30), 0, "长".repeat(MAX_FOLDER_NAME)],
] as const)("stores the normalized label %s with its creation time", (text, createdAt, name) => {
  expect(createFolder(empty(), text, "f_1", createdAt).folders).toEqual([{ id: "f_1", createdAt, name }]);
});
it.each([["  a   b  ", "a b"], ["\t\n ", ""], ["x".repeat(200), "x".repeat(MAX_FOLDER_NAME)],
  ["x".repeat(MAX_FOLDER_NAME - 1) + "🙂", "x".repeat(MAX_FOLDER_NAME - 1)], ["x".repeat(MAX_FOLDER_NAME - 2) + "🙂🙂", "x".repeat(MAX_FOLDER_NAME - 2) + "🙂"],
  ["x".repeat(MAX_FOLDER_NAME - 2) + " 🙂", "x".repeat(MAX_FOLDER_NAME - 2)], ["x".repeat(MAX_FOLDER_NAME - 1) + " y", "x".repeat(MAX_FOLDER_NAME - 1)],
  ["a \ud800 b", "a b"]])(
  "normalizes the standalone name %j", (input, output) => expect(normalizeFolderName(input)).toBe(output),
);
it("uses distinct folder IDs even when the names match", () => {
  const first = createFolder(empty(), "草稿", "f_1", 0);
  expect(createFolder(first, "草稿", "f_2", 0).folders.map(row => row.id)).toEqual(["f_1", "f_2"]);
  const key = newFolderId();
  expect(key).toMatch(/^f_/);
  expect(newFolderId()).not.toBe(key);
});
it.each([["   ", "f_1"], ["工作", ""]])("rejects name %j with ID %j without replacing state", (name, id) => {
  const original = empty();
  expect(createFolder(original, name, id, 0)).toBe(original);
});
it("refuses a duplicate ID even when the new name differs", () => {
  const first = createFolder(empty(), "工作", "f_1", 0);
  expect(createFolder(first, "另一个", "f_1", 0)).toBe(first);
});
it("stops adding at the limit", () => {
  let full = empty();
  for (let n = 0; n < MAX_FOLDERS; n++) full = createFolder(full, "f" + n, "f_" + n, 0);
  expect(full.folders).toHaveLength(MAX_FOLDERS);
  expect(createFolder(full, "再来一个", "f_extra", 0)).toBe(full);
});

const rejected: Record<string, (before: FolderState) => FolderState> = {
  "blank rename": state => renameFolder(state, "f_work", "  "),
  "unknown rename": state => renameFolder(state, "f_nope", "名字"),
  "unknown deletion": state => deleteFolder(state, "f_nope"),
  "unknown assignment": state => assignSite(state, "beta", "f_ghost"),
  "repeated assignment": state => assignSite(state, "alpha", "f_work"),
  "already unfiled": state => assignSite(state, "beta", null),
  "empty slug": state => assignSite(state, "", "f_work"),
};
it.each(Object.entries(rejected))("preserves object identity for %s", (_, operate) => {
  const original = shelf();
  const result = operate(original);
  expect(result).toBe(original);
  expect(result.assign.beta).toBeUndefined();
});
it("keeps membership on rename and drops it on deletion", () => {
  const renamed = renameFolder(shelf(), "f_work", " 正事 ");
  expect(renamed.folders[0]).toMatchObject({ id: "f_work", name: "正事" });
  expect(renamed.assign.alpha).toBe("f_work");
  const remaining = deleteFolder(shelf(), "f_work");
  expect(remaining.folders.map(row => row.id)).toEqual(["f_toy"]);
  expect(remaining.assign.alpha).toBeUndefined();
});
it("moves then unfiles a single site", () => {
  const moved = assignSite(shelf(), "alpha", "f_toy");
  expect(moved.assign.alpha).toBe("f_toy");
  expect(assignSite(moved, "alpha", null).assign.alpha).toBeUndefined();
});

it.each([null, "", "not json", "[]", "12", '"x"', "null"])("recovers empty state from %j", raw => {
  expect(parseFolders(raw)).toEqual(empty());
});
const restore = (folders: unknown[], assign: unknown = {}) => parseFolders(JSON.stringify({ folders, assign }));
it("keeps the first valid ID and supplies a label and timestamp when missing", () => {
  const first = { id: "f_1", name: "A", createdAt: 1 };
  const folders = [first, { name: "无 id" }, null, "x", { id: first.id, name: "重复" }];
  expect(parseFolders(JSON.stringify({ v: 1, folders, assign: {} })).folders).toEqual([first]);
  expect(restore([{ id: first.id }]).folders).toEqual([{ id: first.id, name: "Untitled folder", createdAt: 0 }]);
});
it("rejects malformed assignments independently of valid ones", () => {
  const folders = [{ id: "f_1", name: "A", createdAt: 0 }];
  expect(restore(folders, { a: "f_1", b: "f_gone", c: 7 }).assign).toEqual({ a: "f_1" });
  expect(restore(folders, ["a", "b"]).assign).toEqual({});
});
it("caps stored folders and round-trips a valid shelf", () => {
  const many = Array.from({ length: MAX_FOLDERS + 10 }, (_, n) => ({ id: "f_" + n, name: "n" + n, createdAt: 0 }));
  expect(restore(many).folders).toEqual(many.slice(0, MAX_FOLDERS));
  const state = shelf();
  expect(parseFolders(serializeFolders(state))).toEqual(state);
});

afterEach(() => { vi.unstubAllGlobals(); });
function browser(blocked: boolean) {
  const entries = new Map<string, string>(), dispatchEvent = vi.fn(() => true);
  vi.stubGlobal("window", { dispatchEvent });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem(key: string, value: string) {
      if (blocked) throw Object.assign(new Error("QuotaExceededError"), { name: "QuotaExceededError" });
      entries.set(key, value);
    },
    removeItem(key: string) {
      if (blocked) throw new Error("SecurityError");
      entries.delete(key);
    },
  });
  return { entries, dispatchEvent };
}
it("persists both folders under one key", () => {
  const { entries } = browser(false);
  expect(writeLocal(FOLDERS_KEY, serializeFolders(shelf()))).toBe(true);
  expect(parseFolders(readLocal(FOLDERS_KEY)).folders.map(row => row.id)).toEqual(["f_work", "f_toy"]);
  expect(entries.size).toBe(1);
});
it.each([null, "{}", serializeFolders(shelf())])("reports a refused write of %j and broadcasts once", raw => {
  const { entries, dispatchEvent } = browser(true);
  expect(writeLocal(FOLDERS_KEY, raw)).toBe(false);
  expect(entries.size).toBe(0);
  expect(parseFolders(readLocal(FOLDERS_KEY))).toEqual(empty());
  expect(dispatchEvent).toHaveBeenCalledTimes(1);
});
it("treats denied storage reads as an absent shelf", () => {
  vi.stubGlobal("window", { dispatchEvent: () => true });
  vi.stubGlobal("localStorage", { getItem() { throw new Error("SecurityError"); } });
  expect(readLocal(FOLDERS_KEY)).toBeNull();
  expect(parseFolders(readLocal(FOLDERS_KEY))).toEqual(empty());
});
