import { describe, expect, it } from "vitest";
import { batchChanges, editApplies, editMode, fileChange, type EditedTree, type EditMode } from "@/lib/editing";
import { downloadHeaders } from "@/lib/reading/download";
import { beyondEnd, readSource, readStart, type SourceFile, type TextPage } from "@/lib/reading/text";
import { parseLocator } from "@reslope/contracts/retrieval";

const site = { kind: "folder", currentVersionId: "ver_2" } as const;
const tree = (kind: EditedTree["kind"]): EditedTree => ({ kind, entry: "index.html", toPath: path => path.replace(/^\.\//, "") });

describe("edits", () => {
  it.each<[EditMode, string | undefined, string | undefined, boolean | string]>([
    ["file", undefined, undefined, true], ["file", "ver_1", "ver_1", true],
    ["patch", "ver_2", undefined, true], ["patch", "ver_1", undefined, false],
    ["patch", undefined, undefined, "Patch edits require"], ["patch", "ver_2", "ver_2", "Patch edits require"],
    ["capabilities", "ver_1", undefined, false], ["capabilities", undefined, undefined, "Capabilities-only edits require"],
    ["batch", "ver_2", "ver_2", true], ["batch", "ver_1", "ver_1", false],
    ["batch", undefined, undefined, "Batch edits require"], ["batch", "ver_2", "ver_1", "Batch edits require"],
  ])("%s with expected %s and base %s", (mode, expected, base, outcome) => {
    const run = () => editApplies(mode, site, expected, base);
    if (typeof outcome === "string") expect(run).toThrow(outcome);
    else expect(run()).toBe(outcome);
  });

  it("changes only the capabilities of a document", () => {
    const document = { ...site, kind: "document" as const };
    expect(editApplies("capabilities", document, "ver_2", undefined)).toBe(true);
    for (const mode of ["file", "patch", "batch"] as const) expect(() => editApplies(mode, document, "ver_2", undefined)).toThrow("Document sites cannot be edited");
  });

  it("names the files of a batch once each and keeps a single-file site to its entry", () => {
    const files = (...paths: string[]) => paths.map(path => ({ path, content: "x" }));
    expect(batchChanges(files("a", "./b"), tree("folder"), 2)).toEqual(files("a", "b"));
    for (const paths of [[], ["a", "./a"], ["a", "b", "c"]]) expect(() => batchChanges(files(...paths), tree("folder"), 2)).toThrow("Invalid number of files");
    for (const paths of [["a"], ["index.html", "a"]]) expect(() => batchChanges(files(...paths), tree("single"), 2)).toThrow("must target its entry");
    expect(fileChange({ content: "x", path: "ignored" }, tree("single"))).toEqual({ path: "index.html", content: "x" });
    expect(editMode({ files: [], content: "x" })).toBe("batch");
  });
});

describe("reading", () => {
  const file = (bytes: Buffer): SourceFile => ({
    size: async () => bytes.length,
    range: async (start, end) => ({ bytes: new Uint8Array(bytes.subarray(start, end + 1)), total: bytes.length }),
  });

  it("walks a file by its locators without losing or splitting a character", async () => {
    const text = "\ufeffa€😀漢字\r\n".repeat(9), stored = file(Buffer.from(text));
    for (const size of [1, 2, 3, 7, 50]) {
      let whole = "", page = await readSource("a.txt", stored, undefined, size) as TextPage;
      for (;;) {
        expect(Buffer.from(page.text).toString()).toBe(page.text);
        whole += page.text;
        if (page.next === null) break;
        const start = readStart(new URLSearchParams({ at: page.next }));
        page = await readSource("a.txt", stored, start.from === "source" ? start.byte : -1, size) as TextPage;
      }
      expect(whole).toBe(text.slice(1));
    }
  });

  it("refuses what is not text and answers a position past the end with a call that starts over", async () => {
    expect(await readSource("a.png", file(Buffer.from("x")), undefined, 5)).toBe("not_text");
    expect(await readSource("a.png", file(Buffer.from([1, 0, 2])), 0, 5)).toBe("not_text");
    expect(await readSource("a.txt", file(Buffer.from("abc")), 3, 5)).toMatchObject({ text: "", next: null });
    expect(await readSource("a.txt", file(Buffer.from("abc")), 4, 5)).toEqual({ beyond: 3 });
    const at = parseLocator("text:file/@9#abcdef");
    if (at?.scope !== "text") throw new Error("not a text locator");
    expect(beyondEnd(3, { slug: "s" }, at).next).toEqual({ op: "read", args: { slug: "s", at: "text:file/@0#abcdef" } });
  });

  it("keeps a file name inside its header", () => {
    const headers = new Headers(downloadHeaders({ name: "a\r\nx: \"资料\";.zip", type: "application/zip", versionId: "ver_1", size: 0 }));
    expect(headers.get("content-disposition")).toBe("attachment; filename*=UTF-8''a%0D%0Ax%3A%20%22%E8%B5%84%E6%96%99%22%3B.zip");
    expect(headers.get("content-length")).toBe("0");
    expect(headers.get("cache-control")).toBe("private, no-store");
  });
});
