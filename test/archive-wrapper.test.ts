import { expect, it } from "vitest";
import { wrappingFolder } from "@/lib/archives/tree";

it("finds the one folder an archive wraps its files in", () => {
  expect(wrappingFolder(["site/index.html", "site/assets/s.css"], ["site", "site/assets"])).toBe("site");
  expect(wrappingFolder(["site/index.html"], [])).toBe("site");
});
it("keeps archives with root files, several top-level folders or no files", () => {
  expect(wrappingFolder(["index.html", "site/page.html"], ["site"])).toBeNull();
  expect(wrappingFolder(["a/index.html", "b/index.html"], ["a", "b"])).toBeNull();
  expect(wrappingFolder(["site/index.html"], ["other"])).toBeNull();
  expect(wrappingFolder(["sitemap.html", "site/index.html"], [])).toBeNull();
  expect(wrappingFolder([], ["site", "site/empty"])).toBeNull();
});
