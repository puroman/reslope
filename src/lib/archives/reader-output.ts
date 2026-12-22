import { BadRequestError } from "@/lib/errors";
import { decodeName } from "./tree";

export interface ArchiveEntry { directory: boolean; path: string; size: number; body: AsyncIterable<Buffer> }

/**
 * Reads what scripts/archive/reader.c writes: for each entry a type, the name length, the size,
 * the name and the content. `finished` rejects with the reader's own reason when it gave up.
 */
export async function* readArchive(output: AsyncIterable<Uint8Array>, finished: Promise<void>, maxFileBytes: number): AsyncGenerator<ArchiveEntry> {
  const chunks = output[Symbol.asyncIterator]();
  let buffered = Buffer.alloc(0);
  async function* read(length: number, mayEnd = false): AsyncGenerator<Buffer> {
    for (let left = length; left > 0;) {
      if (!buffered.length) {
        const next = await chunks.next();
        if (next.done) {
          await finished;
          if (mayEnd && left === length) return;
          throw new BadRequestError("The archive is corrupt: it ends in the middle of a file");
        }
        buffered = Buffer.from(next.value);
      }
      const part = buffered.subarray(0, left);
      buffered = buffered.subarray(part.length);
      left -= part.length;
      yield part;
    }
  }
  const take = async (length: number, mayEnd = false) => {
    const parts: Buffer[] = [];
    for await (const part of read(length, mayEnd)) parts.push(part);
    return Buffer.concat(parts);
  };
  for (;;) {
    const header = await take(13, true);
    if (!header.length) return;
    const type = String.fromCharCode(header[0]), nameLength = header.readUInt32BE(1), size = Number(header.readBigUInt64BE(5));
    if (!/[DF]/.test(type) || nameLength > 1024 || !Number.isSafeInteger(size) || size > maxFileBytes) throw new BadRequestError("Invalid archive entry header");
    const path = decodeName(await take(nameLength)).replace(/\/$/, "");
    const body = read(size);
    if (type === "F" || path !== ".") yield { directory: type === "D", path, size, body };
    for await (const unread of body) void unread;
  }
}
