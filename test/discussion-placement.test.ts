import { describe, expect, it } from "vitest";
import type { CommentAnchor, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { previewTarget } from "@reslope/ui/comments/anchored-workspace";
import { carries, commentLink, goalOf, linkedComment, nextStep } from "@reslope/ui/comments/core/placement";

const on = (anchor: object, packagePaths = false) => goalOf({ thread: { id: "t1", anchor: { schemaVersion: 1, filePath: "docs/a.html", ...anchor } as CommentAnchor } } as CommentThreadDetail, { entry: "index.html", packagePaths });
const heading = on({ kind: "html" }), wholeFile = on({ kind: "document" });
const loading = (filePath: string) => ({ ready: false, unavailable: false, filePath }), silent = (filePath: string) => ({ ...loading(filePath), unavailable: true });
const showing = (filePath: string) => ({ ready: true, unavailable: false, filePath });

describe("the way to a comment", () => {
  it("leads to its file, or to the first page of a document artifact", () => {
    expect(heading).toMatchObject({ path: "docs/a.html", marker: { threadId: "t1" } });
    expect(wholeFile).toMatchObject({ path: "docs/a.html", marker: null });
    expect(on({ kind: "pdf", filePath: "preview.pdf" }).marker).toBeNull();
    const pdf = (filePath: string, packagePaths = false) => on({ kind: "pdf", filePath }, packagePaths).path;
    expect([pdf("preview.pdf"), pdf("original/report.pdf")]).toEqual(["index.html", "index.html"]);
    expect([pdf("report.pdf"), pdf("docs/original/a.pdf"), pdf("preview.pdf", true), pdf("original/report.pdf", true)])
      .toEqual(["report.pdf", "docs/original/a.pdf", "preview.pdf", "original/report.pdf"]);
  });

  it.each([
    ["waits for its page while that is loading", heading, loading("docs/a.html"), "wait"],
    ["does not wait for another page", heading, loading("index.html"), "open"],
    ["ends on the right page", heading, showing("docs/a.html"), "arrived"],
    ["opens the right page", heading, showing("index.html"), "open"],
    ["opens a page only once", { ...heading, opened: true }, showing("index.html"), "lost"],
    ["loads a silent page again to point at something", heading, silent("docs/a.html"), "open"],
    ["gives up when it stays silent", { ...heading, opened: true }, silent("docs/a.html"), "lost"],
    ["leaves a silent page alone when there is nothing to point at", wholeFile, silent("docs/a.html"), "lost"],
    ["leaves another silent page for a whole file", wholeFile, silent("index.html"), "open"],
  ] as const)("%s", (_, goal, preview, step) => { expect(nextStep(goal, preview)).toBe(step); });
});

it("looks for a comment in another version only by its words or its own page", () => {
  const of = (anchor: object) => carries({ schemaVersion: 1, filePath: "a.html", ...anchor } as CommentAnchor);
  expect(of({ kind: "html", selector: "p", quote: { exact: "Total" } })).toBe(true);
  expect(of({ kind: "html", selector: "p" })).toBe(false);
  expect([of({ kind: "document" }), of({ kind: "pdf" }), of({ kind: "image" })]).toEqual([false, false, true]);
});

describe("the address of a comment", () => {
  it("is read from the hash first, then from the query", () => {
    expect(linkedComment("#comment=c_1-A", "?thread=t2")).toBe("c_1-A");
    expect(linkedComment("#chapter", "?thread=t2")).toBe("t2");
    expect(linkedComment("", "")).toBeUndefined();
    expect(linkedComment("#comment=../a", "")).toBeUndefined();
    expect(linkedComment("#comment=" + "a".repeat(129), "")).toBeUndefined();
  });

  it("keeps the page the reader is on unless they see every discussion", () => {
    const here = "https://reslope.example/base/v/token?version=2#chapter";
    expect(commentLink(here, "t1", null)).toBe("https://reslope.example/base/v/token?version=2#comment=t1");
    expect(commentLink(here, "t1", "/base/s/demo")).toBe("https://reslope.example/base/s/demo?comments=all#comment=t1");
  });
});

it("names the files of a version in the preview", () => {
  expect(previewTarget("demo", "v2", "")).toBe("/api/preview/demo/?__artifact_version=v2");
  expect(previewTarget("demo", "v2", "a b/ü?.html")).toBe("/api/preview/demo/a%20b/%C3%BC%3F.html?__artifact_version=v2");
  expect(previewTarget("demo", "v2", "img/Chart.PNG", "s&1", "r 1")).toBe(
    "/api/preview/demo/img/Chart.PNG?__artifact_version=v2&__artifact_share=s%261&__artifact_data_reader=r+1&__artifact_image=1");
});
