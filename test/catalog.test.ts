import { expect, it } from "vitest";
import { browse, tagChoices, totals } from "@/lib/catalog/browse";
import { reconcile } from "@/lib/catalog/filing";
import { keywords, windowFor } from "@/lib/catalog/queries";
import { decodeTokenOffsets } from "@/lib/retrieval/extract/characters";

it("counts alternatives within a tag group while keeping unrelated filters", async () => {
  const choices = tagChoices(["design", "stage:draft", "stage:review", "internal"], ["stage"]);
  const calls: string[][][] = [];
  const counts = await choices.counts(async filters => {
    calls.push(filters);
    return ["design", "stage:done"].map(tag => ({ tag, count: calls.length }));
  });
  expect(calls).toEqual([
    [["design"], ["stage:draft", "stage:review"], ["internal"]],
    [["design"], ["internal"]],
  ]);
  expect(counts).toEqual([{ tag: "design", count: 1 }, { tag: "stage:done", count: 2 }]);
});

it("counts sharing choices in the selected folder and clamps pages after filtering", () => {
  const plan = browse({ scope: "owned", folder: "x", sharing: "shared", q: "", sort: "title", page: 9, kind: "single" }, [{ id: "x", tags: [] }], []);
  expect(totals(plan, [
    { kind: "single", folder_id: "x", n: 30, shared: 13 },
    { kind: "single", folder_id: null, n: 2, shared: 1 },
    { kind: "folder", folder_id: "x", n: 8, shared: 4 },
  ])).toMatchObject({
    total: 13, query: { page: 1 }, sharingCounts: { all: 30, shared: 13, private: 17 },
    counts: { all: 14, unfiled: 1, byId: { x: 13 } }, kindCounts: { single: 14, folder: 4 },
  });
});

it("keeps the first 500 import attempts and never files a filed slug again", async () => {
  const assign = Object.fromEntries(Array.from({ length: 501 }, (_, i) => [String(i), "local"]));
  const filed: string[] = [];
  const report = await reconcile({ folders: [{ id: "local", name: "  Notes", createdAt: 1 }], assign },
    [{ id: "saved", name: "notes", createdAt: 2 }], {
      async create() { throw new Error("duplicate folder"); },
      async filed() { return new Set(Object.keys(assign).slice(0, 499)); },
      async file(slug, folder) { filed.push(slug + "/" + folder); return true; },
    });
  expect(filed).toEqual(["499/saved"]);
  expect(report).toEqual({ foldersCreated: 0, foldersMatched: 1, sitesSkipped: 499, sitesFiled: 1 });
});

it("continues a keyword window using the saved cursor inputs", () => {
  const params = new URLSearchParams("q=note&tag=ABC&limit=1&cursor=04.0123456789abcdef");
  const page = windowFor(params, keywords(params), text => {
    expect(text).toBe('["note",["abc"],1,{"includeDrafts":false,"activeOnly":false},2]');
    return "0123456789abcdef";
  });
  expect(page.answer(["a"], 3)).toMatchObject({ next: "5.0123456789abcdef", omitted: 2 });
});

it("maps passage boundaries through both escape and entity decoding", () => {
  const input = "A\\u0026amp;&#x1F34F;B";
  const decoded = decodeTokenOffsets(input);
  expect(decoded.text).toBe("A&🍏B");
  expect(input.slice(decoded.original(2), decoded.original(4))).toBe("&#x1F34F;");
});
