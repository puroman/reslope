import { describe, expect, it } from "vitest";
import { mediaTag } from "@reslope/contracts/package-contract";
import { MEDIA, nextPlace, replacing } from "@reslope/ui/upload/use-upload";

const accepts = (kind: string, version: { fileCount: number; entry?: string; packageMeta?: { files: { path: string }[] } }) =>
  replacing({ slug: "a", title: "A", kind, ...nextPlace({ versions: [{ id: "one", ...version }], currentVersionId: "one" })! }).accept.split(",")[0];
const packed = (...paths: string[]) => ({ fileCount: paths.length, entry: "index.html", packageMeta: { files: paths.map(path => ({ path })) } });

describe("What can replace an artifact", () => {
  it("is a file of the same kind when it has only one", () => {
    expect(accepts("folder", packed("Trail.PNG"))).toBe(".png");
    expect(accepts("folder", packed("in/Chirp.wav"))).toBe(".mp3");
    expect(accepts("folder", packed("Clip.mov"))).toBe(".mp4");
    expect(accepts("folder", packed("data.csv"))).toBe(".csv");
  });

  it("is a page when a page was sent in parts", () => {
    expect(accepts("folder", { fileCount: 1, entry: "report.html" })).toBe(".html");
  });

  it("is an archive when a file alone would arrive in another shape, or when there are more files", () => {
    for (const paths of [["index.html"], ["notes.pdf"], ["inner.zip"], ["a.png", "b.png"]]) expect(accepts("folder", packed(...paths))).toBe(".zip");
    expect(accepts("folder", { fileCount: 2, entry: "index.html" })).toBe(".zip");
  });

  it("names every ending that opens as a picture, a video or a sound", () => {
    for (const [tag, endings] of Object.entries(MEDIA)) for (const ending of endings.split(",")) expect(mediaTag("a" + ending)).toBe(tag);
  });
});
