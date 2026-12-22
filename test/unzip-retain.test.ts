import { describe, expect, it } from "vitest";
import { unzip } from "@/lib/archives/zip";
import { limits } from "@/lib/config";
import { zipFixture, type ZipEntry } from "./zip-fixture";

// No two blocks are alike, so a copy that repeats an earlier block is noticed.
const binary = (size: number) => Uint8Array.from({ length: size }, (_, i) => Math.imul(i, 2654435761) >>> 24);

describe("Keeping a single file after the ZIP upload is released", () => {
  const page = { name: "index.html", content: "<p>Timetable</p>" };
  const examples: [string, ZipEntry[]][] = [
    ["a small page before a large asset", [
      { ...page, stored: true },
      { name: "map.bin", content: binary(256 * 1024), stored: true },
    ]],
    ["a binary file far from the start of the upload", [
      { name: "prefix", content: binary(64 * 1024), stored: true },
      { name: "pixels", content: binary(4096), stored: true },
    ]],
    ["empty, stored and compressed neighbours", [
      { name: "north.txt", content: "N", stored: true },
      { name: "south.txt", content: "S", stored: false },
      { name: "blank.txt", content: "", stored: true },
      { name: "elevation.bin", content: binary(128 * 1024), stored: false },
    ]],
    ["a compressed page and nested script", [
      { ...page, stored: false },
      { name: "app/main.js", content: "renderMap()", stored: false },
    ]],
  ];

  it.each(examples)("preserves content independently for %s", (_, entries) => {
    const upload = new Uint8Array(zipFixture(entries));
    const files = unzip(upload, limits);
    upload.fill(0);
    expect(files.map(file => file.name).sort()).toEqual(entries.map(entry => entry.name).sort());
    for (const { name, content, stored } of entries) {
      const { bytes } = files.find(file => file.name === name)!;
      expect(bytes.buffer, String(name)).not.toBe(upload.buffer);
      expect(Buffer.from(bytes).equals(Buffer.from(content!)), String(name)).toBe(true);
      if (stored) {
        expect(bytes.byteOffset).toBe(0);
        expect(bytes.buffer.byteLength).toBe(bytes.byteLength);
        expect(bytes.byteLength).toBeLessThan(upload.byteLength);
      }
    }
  });
});

describe("Stored data counts against both extraction limits", () => {
  const archive = new Uint8Array(zipFixture([{ name: "tile.bin", content: binary(4096), stored: true }]));
  const budget = { maxFiles: 10, maxFileBytes: 1 << 20, maxBytes: 1 << 20 };

  it("accepts the last permitted byte of a file", () => {
    expect(unzip(archive, { ...budget, maxFileBytes: 4096 })).toHaveLength(1);
  });

  it("rejects an individual file one byte over", () => {
    expect(() => unzip(archive, { ...budget, maxFileBytes: 4095 })).toThrow(/is too large/);
  });

  it("rejects a file that only exceeds the expanded total", () => {
    expect(() => unzip(archive, { ...budget, maxBytes: 4095 })).toThrow(/too large after decompression/);
  });
});
