import { describe, expect, it } from "vitest";
import { unzip } from "@/lib/archives/zip";
import { makeZip } from "./helpers";

const names = (files: { name: string }[]) => files.map((f) => f.name).sort();
const roomy = { maxFiles: 10, maxBytes: 1 << 20, maxFileBytes: 1 << 20 };

describe("unzip — choosing entries and limits", () => {
  it("extracts everything unless the caller chooses", () => {
    expect(names(unzip(makeZip({ "index.html": "<h1>hi</h1>", "app/main.js": "x" }), roomy))).toEqual(["app/main.js", "index.html"]);
  });

  it("counts only the entries the caller wants", () => {
    const entries: Record<string, string> = { "package.json": "{}" };
    for (let i = 0; i < 50; i++) entries[`node_modules/p${i}/index.js`] = "x";
    const limits = { ...roomy, maxFiles: 5 };
    expect(() => unzip(makeZip(entries), limits)).toThrow(/Too many files/);
    expect(names(unzip(makeZip(entries), limits, (name) => !name.startsWith("node_modules/")))).toEqual(["package.json"]);
  });

  it("applies each limit on its own", () => {
    const zip = makeZip({ "a.txt": "0123456789", "b.txt": "0123456789" });
    expect(() => unzip(zip, { ...roomy, maxFiles: 1 })).toThrow(/Too many files/);
    expect(() => unzip(zip, { ...roomy, maxBytes: 15 })).toThrow(/too large after decompression/);
    expect(() => unzip(zip, { ...roomy, maxFileBytes: 5 })).toThrow(/possible zip bomb/);
  });
});
