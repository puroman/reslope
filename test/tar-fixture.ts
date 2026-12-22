import { gzipSync } from "node:zlib";

type Member = { name: string; content?: string; type?: string; link?: string };
const block = 512;

function record(entry: Member): Buffer {
  const data = Buffer.from(entry.content ?? "");
  const bytes = Buffer.alloc(block * (1 + Math.ceil(data.length / block)));
  const header = bytes.subarray(0, block);
  const octal = (value: number, digits: number) => value.toString(8).padStart(digits, "0");

  header.write(entry.name, 0, 100);
  header.write("0000644\0" + "0000000\0" + "0000000\0", 100);
  header.write(octal(data.length, 11), 124);
  header.write(octal(0, 11), 136);
  header.write(entry.type ?? "0", 156, 1);
  header.write(entry.link ?? "", 157, 100);
  header.write("ustar\0" + "00", 257);

  // The checksum includes eight spaces in place of its own field.
  header.fill(0x20, 148, 156);
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(octal(sum, 6) + "\0 ", 148);
  data.copy(bytes, block);
  return bytes;
}

export function tarFixture(entries: Member[], gzip = false): Buffer {
  const members = entries.map(record);
  members.push(Buffer.alloc(2 * block));
  const archive = Buffer.concat(members);
  return gzip ? gzipSync(archive) : archive;
}
