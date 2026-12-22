import { formatLocator, parseLocator } from "@reslope/contracts/retrieval";
import { describe, expect, it } from "vitest";
import { grepArtifact, SOURCE_SCAN_BYTES, SOURCE_WINDOW_BYTES } from "@/lib/retrieval/grep";

const artifact = { slug: "fixture", url: "https://example.test/s/fixture", versionId: "ver_fixture" };

const cursorKey = async () => "fixture-cursor-key";

function source(files: Record<string, Buffer>, onRead = (_length: number) => {}) {
  return {
    files: Object.keys(files),
    async read(file: string, start: number, end: number) {
      const bytes = files[file].subarray(start, end + 1);
      onRead(bytes.length);
      return { bytes, total: files[file].length };
    },
  };
}

describe("artifact source grep", () => {
  it("finds a UTF-8 match crossing a range edge in a 1 MiB line", async () => {
    const offset = SOURCE_WINDOW_BYTES - 2;
    const q = "雪🙂needle";
    const text = Buffer.from("x".repeat(offset) + q + "x".repeat(1024 * 1024 - offset));
    const answer = await grepArtifact(artifact, { q, context: 1 }, source({ "long.txt": text }), cursorKey);
    expect(answer).toMatchObject({ count: 1, scanned: 1, skipped: [], matches: [{
      at: formatLocator({ scope: "source", path: "long.txt", bytes: offset }),
      line: 1, before: "x", match: q, after: "x",
    }] });
    expect(answer.next).toBeUndefined();
  });

  it("resumes after the byte budget while preserving line numbers", async () => {
    const text = Buffer.concat([Buffer.alloc(SOURCE_SCAN_BYTES, "x"), Buffer.from("\nneedle")]);
    let bytes = 0;
    const files = source({ "large.txt": text }, length => { bytes += length; });
    const first = await grepArtifact(artifact, { q: "needle" }, files, cursorKey);
    expect(bytes).toBeLessThanOrEqual(SOURCE_SCAN_BYTES);
    expect(first.matches).toEqual([]);
    expect(first.next).toBeTruthy();
    const next = await grepArtifact(artifact, { q: "needle", cursor: first.next }, files, cursorKey);
    expect(next.matches[0]).toMatchObject({ line: 2, at: `source:large.txt@${SOURCE_SCAN_BYTES + 1}` });
    expect(next.next).toBeUndefined();
  });

  it("skips binary data and resumes folded matches with exact byte offsets", async () => {
    const files = source({
      "asset.bin": Buffer.from("\0NEEDLE"),
      "fixture.txt": Buffer.from("🙂 İ ς\nNEEDLE\nneedle"),
    });
    const opts = { q: "needle", case: false, context: 0, limit: 1 };
    const first = await grepArtifact(artifact, opts, files, cursorKey);
    expect(first).toMatchObject({ count: 1, scanned: 1, skipped: [{ file: "asset.bin", reason: "binary" }], matches: [{ match: "NEEDLE", line: 2 }] });
    expect(parseLocator(first.matches[0].at)).toMatchObject({ bytes: Buffer.byteLength("🙂 İ ς\n") });
    expect(first.next).toBeTruthy();
    const next = await grepArtifact(artifact, { ...opts, cursor: first.next }, files, cursorKey);
    expect(next).toMatchObject({ count: 1, skipped: [], matches: [{ match: "needle", line: 3 }] });
    expect(next.next).toBeUndefined();
    await expect(grepArtifact(artifact, { ...opts, q: "other", cursor: first.next }, files, cursorKey)).rejects.toThrow(/cursor/);
  });

  it("skips a file with a NUL at byte 7000 and names the file and reason", async () => {
    const bytes = Buffer.alloc(7010, "x");
    bytes.write("needle");
    bytes[7000] = 0;
    const files = source({ "binary.log": bytes });
    expect(await grepArtifact(artifact, { q: "needle" }, files, cursorKey)).toMatchObject({
      count: 0, scanned: 0, skipped: [{ file: "binary.log", reason: "binary" }],
    });
  });

  it("finds ANSI log text and preserves offsets after malformed UTF-8 and late NULs", async () => {
    const prefix = Buffer.from("needle\x1b[31m\n" + "x".repeat(SOURCE_WINDOW_BYTES - 13));
    const malformed = Buffer.from([0xe2, 0x82, 0, 0xff, 10]);
    const bytes = Buffer.concat([prefix, malformed, Buffer.from("needle\x1b[0m")]);
    const files = source({ "app.log": bytes });
    const first = await grepArtifact(artifact, { q: "needle", limit: 1 }, files, cursorKey);
    expect(first).toMatchObject({ count: 1, skipped: [], matches: [{ line: 1, match: "needle", after: expect.stringContaining("\x1b[31m") }] });
    expect(first.next).toBeTruthy();
    const second = await grepArtifact(artifact, { q: "needle", limit: 1, cursor: first.next }, files, cursorKey);
    expect(second).toMatchObject({ count: 1, skipped: [], matches: [{ line: 3, before: expect.stringContaining("\ufffd\0") }] });
    expect(parseLocator(second.matches[0].at)).toMatchObject({ bytes: prefix.length + malformed.length });
    expect(second.next).toBeUndefined();
  });

  it("advances on small budgets even when the first match must be truncated", async () => {
    const q = "a".repeat(300);
    const opts = { q, max_chars: 256 };
    const text = [{ kind: "file" as const, path: "plain.txt", hash: "abcdef", body: [q, q, q].join("\n"), truncated: false }];
    const first = await grepArtifact(artifact, opts, text, cursorKey);
    expect(first).toMatchObject({ count: 1, omitted: 2, matches: [{ line: 1, before: "", after: "", truncated: true }] });
    expect(first.matches[0].match.length).toBeGreaterThan(0);
    expect(first.matches[0].match.length).toBeLessThan(q.length);
    expect(first.next).toBeTruthy();
    const second = await grepArtifact(artifact, { ...opts, cursor: first.next }, text, cursorKey);
    expect(second).toMatchObject({ count: 1, omitted: 1, matches: [{ line: 2, truncated: true }] });
    expect(second.next).toBeTruthy();
    expect(second.next).not.toBe(first.next);
    const last = await grepArtifact(artifact, { ...opts, cursor: second.next }, text, cursorKey);
    expect(last).toMatchObject({ count: 1, matches: [{ line: 3, truncated: true }] });
    expect(last.next).toBeUndefined();
    expect(last.omitted).toBeUndefined();
  });

  it("rejects cursor replay across artifacts, versions and scopes", async () => {
    const opts = { q: "needle", limit: 1, in: "source" as const };
    const files = source({ "fixture.txt": Buffer.from("needle needle") });
    const first = await grepArtifact(artifact, opts, files, cursorKey);
    expect(first.next).toBeTruthy();
    const resumed = { ...opts, cursor: first.next };
    await expect(grepArtifact({ ...artifact, slug: "other" }, resumed, files, cursorKey)).rejects.toThrow(/cursor/);
    await expect(grepArtifact({ ...artifact, versionId: "ver_other" }, resumed, files, cursorKey)).rejects.toThrow(/cursor/);
    await expect(grepArtifact(artifact, { ...resumed, in: "text" }, [{ kind: "file", path: "plain.txt", hash: "abcdef", body: "needle needle", truncated: false }], cursorKey)).rejects.toThrow(/cursor/);
  });

  it("honors the serialized character budget with an exact continuation", async () => {
    const text = ('🙂 "needle" ' + "x".repeat(30) + "\n").repeat(100);
    const files = source({ "fixture.txt": Buffer.from(text) });
    const first = await grepArtifact(artifact, { q: "needle" }, files, cursorKey);
    expect(JSON.stringify(first).length).toBeLessThanOrEqual(4_000);
    expect(first.omitted).toBe(100 - first.count);
    expect(first.next).toBeTruthy();
    const next = await grepArtifact(artifact, { q: "needle", cursor: first.next }, files, cursorKey);
    expect(next.matches[0].line).toBe(first.count + 1);
  });
});
