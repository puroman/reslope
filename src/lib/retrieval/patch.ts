import { formatLocator, RETRIEVAL_LIMITS, type PatchAnswer, type PatchEdit } from "@reslope/contracts/retrieval";
import { toUSVString } from "node:util";
import { BadRequestError } from "@/lib/errors";

export class PatchMatchError extends Error {
  constructor(readonly path: string, editNumber: number, readonly count: number) {
    super(count === 0
      ? `Edit ${editNumber}: old_str was not found.`
      : `Edit ${editNumber}: old_str matched ${count} times.`);
  }
}

export class PatchSizeError extends Error {
  constructor() {
    super("Patch edits support files up to 16 MiB.");
  }
}

function countMatches(text: string, needle: string, from: number): number {
  const prefix = new Uint32Array(needle.length);
  for (let i = 1, matched = 0; i < needle.length; i++) {
    while (matched && needle[i] !== needle[matched]) matched = prefix[matched - 1];
    if (needle[i] === needle[matched]) matched++;
    prefix[i] = matched;
  }
  let count = 0;
  for (let i = from, matched = 0; i < text.length; i++) {
    while (matched && text[i] !== needle[matched]) matched = prefix[matched - 1];
    if (text[i] === needle[matched]) matched++;
    if (matched === needle.length) {
      count++;
      matched = prefix[matched - 1];
    }
  }
  return count;
}

export function applyPatch(path: string, bytes: Uint8Array, edits: PatchEdit[]): { content: string; locations: PatchAnswer["edits"] } {
  let content: string;
  try {
    content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new BadRequestError("Patch edits require a UTF-8 text file");
  }
  const offsets: number[] = [];
  for (const [index, { old_str, new_str }] of edits.entries()) {
    if (!old_str || toUSVString(old_str) !== old_str || toUSVString(new_str) !== new_str) {
      throw new BadRequestError("Patch strings must be valid Unicode and old_str must be nonempty");
    }
    const start = content.indexOf(old_str);
    if (start < 0) throw new PatchMatchError(path, index + 1, 0);
    const second = content.indexOf(old_str, start + 1);
    if (second >= 0) throw new PatchMatchError(path, index + 1, 1 + countMatches(content, old_str, second));

    const end = start + old_str.length;
    for (let i = 0; i < offsets.length; i++) {
      if (offsets[i] >= end) offsets[i] += new_str.length - old_str.length;
      else if (offsets[i] >= start) offsets[i] = start;
    }
    offsets.push(start);
    content = content.slice(0, start) + new_str + content.slice(end);
  }
  if (Buffer.byteLength(content) > RETRIEVAL_LIMITS.maxPatchFileBytes) throw new PatchSizeError();

  const locations: PatchAnswer["edits"] = [];
  let previous = 0;
  let byteOffset = 0;
  for (const index of [...offsets.keys()].sort((a, b) => offsets[a] - offsets[b])) {
    const offset = offsets[index];
    byteOffset += Buffer.byteLength(content.slice(previous, offset));
    previous = offset;
    locations[index] = { at: formatLocator({ scope: "source", path, bytes: byteOffset }) };
  }
  return { content, locations };
}
