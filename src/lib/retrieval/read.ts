import { createHash } from "node:crypto";

export interface WholeTextPage {
  text: string;
  start: number;
  nextOffset: number | null;
  total: number;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

export function sliceWholeText(text: string, offset: number, maxChars: number): WholeTextPage {
  const total = text.length;
  let start = offset;
  if (start > 0 && start < total && isHighSurrogate(text.charCodeAt(start - 1)) && isLowSurrogate(text.charCodeAt(start))) {
    start -= 1;
  }
  let end = Math.min(total, start + maxChars);
  if (end > start && end < total && isHighSurrogate(text.charCodeAt(end - 1)) && isLowSurrogate(text.charCodeAt(end))) {
    end -= 1;
  }
  if (end === start && start < total) {
    end = start + (isHighSurrogate(text.charCodeAt(start)) && start + 1 < total && isLowSurrogate(text.charCodeAt(start + 1)) ? 2 : 1);
  }
  return { text: text.slice(start, end), start, nextOffset: end < total ? end : null, total };
}

export interface BytePage {
  text: string;
  consumed: number;
}

function sequenceLength(lead: number): number {
  if (lead < 0x80) return 1;
  if (lead >= 0xc2 && lead <= 0xdf) return 2;
  if (lead >= 0xe0 && lead <= 0xef) return 3;
  if (lead >= 0xf0 && lead <= 0xf4) return 4;
  return 1;
}

function byteWindowRange(bytes: Uint8Array, start: number, atEof: boolean): { from: number; to: number } {
  let from = start;
  if (start < bytes.length && continuationByte(bytes[start])) {
    for (let lead = start - 1; lead >= Math.max(0, start - 3); lead--) {
      if (continuationByte(bytes[lead])) continue;
      from = Math.max(start, lead + utf8Span(bytes, lead));
      break;
    }
  }
  let to = bytes.length;
  if (!atEof && to > from) {
    let lead = bytes.length - 1;
    let continuations = 0;
    while (lead >= from && (bytes[lead] & 0xc0) === 0x80 && continuations < 3) {
      lead -= 1;
      continuations += 1;
    }
    if (lead >= from && (bytes[lead] & 0xc0) !== 0x80) {
      const expected = sequenceLength(bytes[lead]);
      if (expected > 1 && bytes.length - lead < expected) to = lead;
    }
  }
  return { from, to };
}

export function decodeBytePage(bytes: Uint8Array, offset: number, atEof: boolean): BytePage {
  const start = Math.min(offset, 3);
  const { from, to } = byteWindowRange(bytes, start, atEof);
  return { text: new TextDecoder("utf-8", { ignoreBOM: offset !== 0 }).decode(bytes.subarray(from, to)), consumed: to - start };
}

export const BINARY_PREFIX_BYTES = 8 * 1024;

export function isBinarySourcePrefix(bytes: Uint8Array): boolean {
  return bytes.subarray(0, BINARY_PREFIX_BYTES).includes(0);
}

export function continuationByte(byte: number) {
  return (byte & 0xc0) === 0x80;
}

export function utf8Span(bytes: Uint8Array, start: number) {
  const lead = bytes[start];
  const length = lead >= 0xc2 && lead <= 0xdf ? 2 :
    lead >= 0xe0 && lead <= 0xef ? 3 : lead >= 0xf0 && lead <= 0xf4 ? 4 : 1;
  if (length === 1) return 1;
  const second = bytes[start + 1];
  const min = lead === 0xe0 ? 0xa0 : lead === 0xf0 ? 0x90 : 0x80;
  const max = lead === 0xed ? 0x9f : lead === 0xf4 ? 0x8f : 0xbf;
  if (!(second >= min && second <= max)) return 1;
  let consumed = 2;
  while (consumed < length && start + consumed < bytes.length && continuationByte(bytes[start + consumed])) consumed++;
  return consumed;
}

export function hash6Of(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex").slice(0, 6);
}
