import { expect, it } from "vitest";
import { limits } from "@/lib/config";
import { createSite } from "@/lib/sites";
import { measureUpload } from "@/lib/storage/rules/versions";
import { folderFiles } from "./helpers";

const chunk = 2 * 1024 * 1024;
function files(count: number, size: number) {
  return Array.from({ length: count }, (_, i) => ({ relpath: `f${i}.txt`, bytes: new Uint8Array(size) }));
}

it.each([
  ["empty version", () => [], /at least one file/],
  ["file count", () => files(limits.maxFiles + 1, 1), /too many files/],
  ["single file", () => [{ relpath: "big.bin", bytes: new Uint8Array(limits.maxFileBytes + 1) }], /file too large/],
  ["total bytes", () => files(Math.floor(limits.maxBytes / chunk) + 2, chunk), /site too large/],
] as const)("rejects an upload for %s", (_, upload, reason) => {
  expect(() => measureUpload(upload(), limits)).toThrow(reason);
});

it("allows exactly the configured number of files", () => {
  expect(measureUpload(files(limits.maxFiles, 1), limits)).toEqual({ fileCount: limits.maxFiles, byteSize: limits.maxFiles });
});

it("rejects a folder entry outside the site at creation", async () => {
  const files = folderFiles({ "../evil.html": "<body>x</body>" });
  await expect(createSite({ mode: "folder", files })).rejects.toThrow();
});
