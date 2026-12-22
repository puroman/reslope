import { crc32, inflateRawSync } from "node:zlib";
import { BadRequestError } from "@/lib/errors";
import { decodeName, type TreeLimits } from "./tree";

/** The end record is 22 bytes, followed by a comment of at most 65,535. */
export const ZIP_TAIL_BYTES = 22 + 0xffff;
const damaged = (detail: string) => new BadRequestError(`The ZIP archive is damaged or incomplete: ${detail}`);

const zip64 = () => new BadRequestError("ZIP64 is unsupported");

/** Finds the list of entries. `strict` also refuses ZIP64 records that merely repeat the plain ones. `tail` is the whole archive or its last ZIP_TAIL_BYTES. */
export function zipDirectory(tail: Buffer, strict = false): { count: number; offset: number } {
  for (let end = tail.length - 22; end >= 0 && end >= tail.length - ZIP_TAIL_BYTES; end--) {
    if (tail.readUInt32LE(end) !== 0x06054b50 || end + 22 + tail.readUInt16LE(end + 20) !== tail.length) continue;
    const count = tail.readUInt16LE(end + 10), size = tail.readUInt32LE(end + 12), offset = tail.readUInt32LE(end + 16);
    if (tail.readUInt16LE(end + 4) || tail.readUInt16LE(end + 6) || tail.readUInt16LE(end + 8) !== count) throw new BadRequestError("Multi-volume ZIP is unsupported");
    if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff) throw zip64();
    if (strict && end >= 20 && tail.readUInt32LE(end - 20) === 0x07064b50) throw zip64();
    return { count, offset };
  }
  throw new BadRequestError("Not a valid ZIP archive, or an incomplete one: its list of files is missing");
}

/** Reads the wanted files into memory. The limits hold while inflating, because the sizes in an archive can lie. */
export function unzip(archive: Uint8Array, limits: TreeLimits, wanted: (name: string) => boolean = () => true): { name: string; bytes: Uint8Array }[] {
  const zip = Buffer.from(archive.buffer, archive.byteOffset, archive.byteLength);
  const files: { name: string; bytes: Uint8Array }[] = [];
  let total = 0;
  let { count, offset: at } = zipDirectory(zip);
  for (; count > 0; count--) {
    if (at + 46 > zip.length || zip.readUInt32LE(at) !== 0x02014b50) throw damaged("its list of files is unreadable");
    const nameEnd = at + 46 + zip.readUInt16LE(at + 28);
    const rawName = zip.subarray(at + 46, nameEnd), entry = zip.subarray(at, at + 46);
    at = nameEnd + entry.readUInt16LE(30) + entry.readUInt16LE(32);
    if (/[\\/]$/.test(rawName.toString()) || !wanted(rawName.toString())) continue;

    const name = decodeName(rawName);
    if (entry.readUInt16LE(8) & 1) throw new BadRequestError(`Encrypted archive entries are not supported: ${name}`);
    if ((entry.readUInt16LE(40) & 0o170000) === 0o120000) throw new BadRequestError(`Linked archive entries are not supported: ${name}`);
    if (files.length >= limits.maxFiles) throw new BadRequestError(`Too many files in the archive: the limit is ${limits.maxFiles}`);

    const header = entry.readUInt32LE(42), size = entry.readUInt32LE(20);
    if (header + 30 > zip.length || zip.readUInt32LE(header) !== 0x04034b50) throw damaged(name);
    const start = header + 30 + zip.readUInt16LE(header + 26) + zip.readUInt16LE(header + 28);
    if (start + size > zip.length) throw damaged(name);
    const bytes = expand(zip.subarray(start, start + size), entry.readUInt16LE(10), name, limits.maxFileBytes);
    if (crc32(bytes) !== entry.readUInt32LE(16)) throw damaged(`${name} does not match its checksum`);
    total += bytes.length;
    if (total > limits.maxBytes) throw new BadRequestError(`The archive is too large after decompression: the limit is ${Math.round(limits.maxBytes / 1048576)}MB (possible zip bomb)`);
    files.push({ name, bytes });
  }
  return files;
}

function expand(data: Buffer, method: number, name: string, maxBytes: number): Uint8Array {
  const tooLarge = () => new BadRequestError(`A file in the archive is too large: ${name}. The limit is ${Math.round(maxBytes / 1048576)}MB per file (possible zip bomb)`);
  if (method !== 0 && method !== 8) throw new BadRequestError(`Unsupported compression method (${method}): ${name}`);
  // Some tools write nothing at all for an empty compressed file.
  if (method === 0 || !data.length) {
    if (data.length > maxBytes) throw tooLarge();
    return new Uint8Array(data); // A view would keep the whole archive in memory.
  }
  try {
    return inflateRawSync(data, { maxOutputLength: maxBytes });
  } catch (error) {
    throw (error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" ? tooLarge() : damaged(name);
  }
}
