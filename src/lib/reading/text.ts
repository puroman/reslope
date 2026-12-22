import {
  formatLocator, parseLocator, RETRIEVAL_ERROR_HINTS, RETRIEVAL_LIMITS, type ReadRequest, type RetrievalError, type TextLocator,
} from "@reslope/contracts/retrieval";
import { BadRequestError } from "@/lib/errors";
import { BINARY_PREFIX_BYTES, decodeBytePage, isBinarySourcePrefix, sliceWholeText, utf8Span } from "@/lib/retrieval/read";

const DEFAULT_MAX_CHARS = 20_000;
export const MAX_WHOLE_FILE_BYTES = 2 * 1024 * 1024;
/** How often a page grows when its first characters do not fit in the bytes asked for. */
const MAX_WIDENINGS = 4;
const TEXT_FILE = /\.(html?|css|m?js|cjs|tsx?|jsx|json|md|markdown|txt|csv|tsv|xml|svg|ya?ml|toml|ini|env|sh|py|rb|go|rs|java|c|h|cpp|hpp|sql|vue|svelte|astro|map|webmanifest)$/i;

export type ReadStart = { maxChars: number } & (
  /** `byte` is unset when the caller asked for the file and named no position. */
  | { from: "source"; path: string; byte?: number }
  | { from: "text"; char: number; at?: TextLocator });

function wholeNumber(raw: string): number {
  const value = Number(raw);
  if (/^(0|[1-9][0-9]*)$/.test(raw) && Number.isSafeInteger(value)) return value;
  throw new BadRequestError("offset must be a non-negative integer");
}

export function readStart(params: URLSearchParams): ReadStart {
  const size = params.get("max_chars"), file = params.get("file"), at = params.get("at"), offset = params.get("offset");
  const maxChars = size === null ? DEFAULT_MAX_CHARS : Number(size);
  if (!Number.isInteger(maxChars) || maxChars < 1 || maxChars > RETRIEVAL_LIMITS.maxReadChars) {
    throw new BadRequestError(`max_chars must be an integer from 1 to ${RETRIEVAL_LIMITS.maxReadChars}`);
  }
  if (at === null) {
    const position = offset === null ? undefined : wholeNumber(offset);
    return file === null ? { maxChars, from: "text", char: position ?? 0 } : { maxChars, from: "source", path: file, byte: position };
  }
  if (offset !== null) throw new BadRequestError("pass at or offset, not both; next from a previous answer is a locator for at");
  const locator = parseLocator(at);
  if (!locator) throw new BadRequestError("at is not a valid locator; pass the at or next value from a previous read answer");
  if (locator.scope === "text") {
    if (file !== null) throw new BadRequestError("an extracted text locator cannot be combined with file");
    return { maxChars, from: "text", char: locator.chars, at: locator };
  }
  if (file !== null && file !== locator.path) throw new BadRequestError("at and file name different files; pass one of them");
  return { maxChars, from: "source", path: locator.path, byte: locator.bytes };
}

export interface TextPage {
  text: string;
  at: string;
  next: string | null;
  total: number;
}
export type SourceProblem = "not_text" | "too_large" | { beyond: number };
/** One file of the version being read. */
export interface SourceFile {
  size(): Promise<number | null>;
  /** Reads bytes `start` to `end`, both included, and reports the size of the file. */
  range(start: number, end: number): Promise<{ bytes: Uint8Array; total: number }>;
}

const sourceAt = (path: string, bytes: number) => formatLocator({ scope: "source", path, bytes });

async function firstPage(path: string, file: SourceFile, maxChars: number): Promise<TextPage | SourceProblem> {
  if (!TEXT_FILE.test(path)) return "not_text";
  const { bytes, total } = await file.range(0, MAX_WHOLE_FILE_BYTES - 1);
  if (total > MAX_WHOLE_FILE_BYTES) return "too_large";
  const page = sliceWholeText(new TextDecoder().decode(bytes), 0, maxChars);
  let next: string | null = null;
  if (page.nextOffset !== null) {
    const hasMark = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
    let read = hasMark ? 3 : 0;
    for (let point = [...page.text].length; point > 0; point--) read += utf8Span(bytes, read);
    next = sourceAt(path, read);
  }
  return { text: page.text, at: sourceAt(path, 0), next, total: page.total };
}

async function laterPage(path: string, file: SourceFile, byte: number, maxChars: number): Promise<TextPage | SourceProblem> {
  const at = sourceAt(path, byte), size = await file.size();
  if (size !== null && byte > size) return { beyond: size };
  if (byte === size) return { text: "", at, next: null, total: size };

  // The position can be inside a character, so the window starts at the earliest byte that character can have.
  const start = Math.max(0, byte - 3);
  let { bytes, total } = await file.range(start, byte + maxChars - 1);
  if (byte > total) return { beyond: total };
  const readToEnd = () => start + bytes.length >= total;
  let page = decodeBytePage(bytes, byte, readToEnd());
  for (let round = 0; round < MAX_WIDENINGS && !page.consumed && !readToEnd(); round++) {
    ({ bytes, total } = await file.range(start, start + bytes.length + 2));
    page = decodeBytePage(bytes, byte, readToEnd());
  }
  if (!page.consumed && bytes.length) page = decodeBytePage(bytes, byte, true);

  const holdsPrefix = byte === 0 && bytes.length >= Math.min(BINARY_PREFIX_BYTES, total);
  if (isBinarySourcePrefix(holdsPrefix ? bytes : (await file.range(0, BINARY_PREFIX_BYTES - 1)).bytes)) return "not_text";
  const end = byte + page.consumed;
  return { text: page.text, at, next: end < total ? sourceAt(path, end) : null, total };
}

/** Without a position the total counts characters; with one it counts bytes, as the locators do. */
export function readSource(path: string, file: SourceFile, byte: number | undefined, maxChars: number): Promise<TextPage | SourceProblem> {
  return byte === undefined ? firstPage(path, file, maxChars) : laterPage(path, file, byte, maxChars);
}

/** The answer to a position past the end, with a call that starts over. */
export function beyondEnd(
  total: number, call: Pick<ReadRequest, "slug" | "version_id" | "max_chars" | "file">, at?: TextLocator,
): RetrievalError {
  const [subject, unit] = call.file === undefined ? ["text", "characters"] : ["file", "bytes"];
  return {
    code: "offset_out_of_range",
    message: `offset is out of range for a ${subject} of ${total} ${unit}`,
    hint: RETRIEVAL_ERROR_HINTS.offset_out_of_range,
    total,
    next: { op: "read", args: at ? { ...call, at: formatLocator({ ...at, chars: 0 }) } : { ...call, offset: 0 } },
  };
}
