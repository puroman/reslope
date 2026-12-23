import { describe, expect, it } from "vitest";
import { previewLocationTarget } from "../apps/web/src/reader-preview-location";

describe("reader preview deep links", () => {
  it("forwards the initial fragment and artifact query while preserving the reader binding", () => {
    const target = previewLocationTarget(
      "/api/preview/example/?__artifact_version=v1&__artifact_data_reader=reader",
      "?tab=labels&filter=a&filter=b&version=other&thread=host&share=outer-share&t=edit-token&thumb=1&__artifact_data_reader=fake",
      "#tracker",
    );
    const url = new URL(target, "https://artifacts.example");
    expect(url.hash).toBe("#tracker");
    expect(url.searchParams.get("tab")).toBe("labels");
    expect(url.searchParams.getAll("filter")).toEqual(["a", "b"]);
    expect(url.searchParams.get("__artifact_version")).toBe("v1");
    expect(url.searchParams.getAll("__artifact_data_reader")).toEqual(["reader"]);
    expect(url.searchParams.has("version")).toBe(false);
    for (const key of ["thread", "share", "t", "thumb"]) expect(url.searchParams.has(key)).toBe(false);
  });
});
