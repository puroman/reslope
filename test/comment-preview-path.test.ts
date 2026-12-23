import { expect, it } from "vitest";
import { canonicalPreviewPath } from "@reslope/contracts/discussions/preview-path";
import { safeRelativePath } from "@/lib/storage";

it.each([
  [".docs/page.html", ".docs/page.html"], [".assets/chart.svg", ".assets/chart.svg"],
  ["./.docs/page.html", ".docs/page.html"], ["folder\\image.png", "folder/image.png"],
  ["cafe\u0301/page.html", "café/page.html"], ["a%20b.html", "a%20b.html"],
  ["字".repeat(85), "字".repeat(85)],
])("resolves %s to the same stored name inside and outside the frame", (name, expected) => {
  expect(safeRelativePath(name)).toBe(expected);
  expect(canonicalPreviewPath(name)).toBe(expected);
});

it.each(["", "/a", "a//b", "a/./b", "a/../b", "a\0b", "x".repeat(256), "字".repeat(86) + "/a",
  Array(6).fill("x".repeat(180)).join("/"), "../escape.png"])("blocks %j in either mode", name => {
  expect(() => safeRelativePath(name)).toThrow();
  expect(canonicalPreviewPath(name)).toBeNull();
  expect(canonicalPreviewPath(name, true)).toBeNull();
});

it.each([".git/a", ".GIT/a", "NODE_MODULES/a", ".git/image.png", "node_modules/lib/image.png"])(
  "requires a package for %s", name => {
    expect(() => safeRelativePath(name)).toThrow();
    expect(canonicalPreviewPath(name)).toBeNull();
    expect(safeRelativePath(name, "package")).toBe(name);
    expect(canonicalPreviewPath(name, true)).toBe(name);
  });

it("rejects a Windows drive in a package", () => {
  expect(canonicalPreviewPath("C:/report.html", true)).toBeNull();
});
