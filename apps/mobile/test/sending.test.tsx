import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { it } from "node:test";
import type { File } from "expo-file-system";
import { digest, fileToSend } from "../src/sending.ts";

const MB = 1024 * 1024, content = new Uint8Array(9 * MB + 5).map((_, at) => at * 31 + (at >> 13) + (at >> 21) * 7);
const hash = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
/** A file of the phone: how it was read, and what is open. */
function onPhone(bytes = content) {
  const reads: [number, number][] = [], state = { open: 0 };
  const file = { open() {
    state.open++;
    return { offset: 0, close() { state.open--; }, async readBytes(length: number) {
      const some = bytes.slice(this.offset, this.offset + length);
      reads.push([this.offset, length]);
      this.offset += some.length;
      return some;
    } };
  } };
  return { file: fileToSend(file as unknown as File, { name: "a.zip", size: content.length }), reads, state };
}

it("reads from the phone only the part that is asked for", async () => {
  const { file, reads, state } = onPhone();
  const part = file.slice(4 * MB, 8 * MB), rest = file.slice(8 * MB, 99 * MB);
  assert.deepEqual([file.name, file.size, part.size, rest.size, file.slice(99 * MB).size], ["a.zip", content.length, 4 * MB, MB + 5, 0]);
  assert.equal(reads.length, 0);
  assert.equal(await digest(part), hash(content.subarray(4 * MB, 8 * MB)));
  assert.deepEqual(reads, [[4 * MB, 4 * MB]]);
  assert.equal(await digest(rest), hash(content.subarray(8 * MB)));
  assert.equal(await digest(rest.slice(1, 3)), hash(content.subarray(8 * MB + 1, 8 * MB + 3)));
  // A whole file goes through in steps, so that the phone never makes one large copy more.
  assert.equal(await digest(file), hash(content));
  assert.equal(Math.max(...reads.map(([, length]) => length)), 4 * MB);
  assert.equal(state.open, 0);
});

it("sends no half file when it has become shorter", async () => {
  const { file, state } = onPhone(content.subarray(0, 5 * MB));
  await assert.rejects(file.arrayBuffer(), /shorter/);
  assert.equal(state.open, 0);
});

it("reads a text of React Native's own", async () => {
  class FileReader { result?: ArrayBuffer; onload?: () => void; readAsArrayBuffer({ text }: { text: string }) { this.result = new TextEncoder().encode(text).buffer; this.onload!(); } }
  const before = globalThis.FileReader;
  globalThis.FileReader = FileReader as never;
  try { assert.equal(await digest({ text: "[\"a\"]" } as unknown as Blob), hash("[\"a\"]")); } finally { globalThis.FileReader = before; }
});
