import { isUtf8 } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  DEFAULT_RETRIEVAL_BUDGETS, RETRIEVAL_LIMITS, RETRIEVAL_NOTICE, formatLocator,
  type GrepAnswer, type GrepMatch, type GrepRequest,
} from "@reslope/contracts/retrieval";
import { BadRequestError } from "@/lib/errors";
import { continuationByte, isBinarySourcePrefix, utf8Span } from "./read";
import type { ExtractedFile } from "./content-index";
import { countNewlines, fileGlob, literalScanner, passage } from "./scan";

export const SOURCE_WINDOW_BYTES = 256 * 1024;
export const SOURCE_SCAN_BYTES = 32 * 1024 * 1024;

type Artifact = Pick<GrepMatch, "slug" | "url" | "versionId">;
type Source = ExtractedFile[] | {
  files: string[];
  read(file: string, start: number, end: number): Promise<{ bytes: Uint8Array; total: number }>;
};
type Position = [file: number, offset: number, line: number];
type CursorKey = () => Promise<string>;

function invalidCursor(): never {
  throw new BadRequestError("Invalid grep cursor. Restart the search without a cursor or use the original query and version.");
}

function cursorCodec(artifact: Artifact, query: GrepRequest, key: CursorKey, textHashes: string[]) {
  const search = JSON.stringify([artifact.slug, artifact.versionId, query.q, query.in ?? "text", query.file, query.case ?? true, textHashes]);
  let secret: string | undefined;
  async function signature(position: string) {
    secret ??= await key();
    return createHmac("sha256", secret).update("artifact-grep-v1\0").update(search).update(position).digest("base64url");
  }
  return {
    async decode(cursor: string): Promise<Position> {
      const [position, mac, extra] = cursor.split(".");
      if (!position || !mac || extra !== undefined || !/^\d+-\d+-[1-9]\d*$/.test(position)) invalidCursor();
      const expected = await signature(position);
      if (mac.length !== expected.length || Buffer.byteLength(mac) !== mac.length || !timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) invalidCursor();
      return position.split("-").map(Number) as Position;
    },
    async encode(position: Position) {
      const value = position.join("-");
      return value + "." + await signature(value);
    },
  };
}

const utf8 = new TextDecoder("utf-8", { ignoreBOM: true });

function utf8Boundary(bytes: Uint8Array, at: number) {
  if (at === bytes.length || !continuationByte(bytes[at])) return at;
  for (let start = at - 1; start >= Math.max(0, at - 3); start--) {
    if (!continuationByte(bytes[start])) return Math.max(at, start + utf8Span(bytes, start));
  }
  return at;
}

function textWindow(bytes: Uint8Array, left: number, start: number, end: number, right: number) {
  const middleBytes = bytes.subarray(start, end);
  const before = utf8.decode(bytes.subarray(left, start));
  const middle = utf8.decode(middleBytes);
  const after = utf8.decode(bytes.subarray(end, right));
  let offsets: Uint32Array | undefined;
  if (!isUtf8(middleBytes)) {
    offsets = new Uint32Array(middle.length + 1);
    let index = 0;
    for (const point of middle) {
      offsets[index + point.length] = offsets[index] + utf8Span(middleBytes, offsets[index]);
      index += point.length;
    }
  }
  return { text: before + middle + after, from: before.length, until: before.length + middle.length, offsets };
}

function truncateMatch(hit: GrepMatch, budget: number) {
  const points = [...hit.match];
  hit.truncated = true;
  hit.match = "";
  let remaining = budget - JSON.stringify(hit).length;
  for (const point of points) {
    const size = JSON.stringify(point).length - 2;
    if (hit.match && size > remaining) break;
    hit.match += point;
    remaining -= size;
  }
}

export async function grepArtifact(artifact: Artifact, query: GrepRequest, source: Source, key: CursorKey): Promise<GrepAnswer> {
  const cursor = cursorCodec(artifact, query, key, Array.isArray(source) ? source.map(file => file.hash) : []);
  const [fileIndex, offset, firstLine] = query.cursor ? await cursor.decode(query.cursor) : [0, 0, 1];
  const context = query.context ?? RETRIEVAL_LIMITS.defaultGrepContext;
  const limit = query.limit ?? RETRIEVAL_LIMITS.defaultGrepLimit;
  const maxChars = query.max_chars ?? DEFAULT_RETRIEVAL_BUDGETS.grepChars;
  const scan = literalScanner(query.q, query.case ?? true);
  const answer: GrepAnswer = {
    versionId: artifact.versionId, notice: RETRIEVAL_NOTICE, matches: [], count: 0, scanned: 0, skipped: [],
  };
  let chars = JSON.stringify(answer).length + 100;
  let continuation: Position | undefined;
  function add(file: string, at: string, line: number, text: string, start: number, end: number, position: Position) {
    if (answer.count === limit) {
      continuation = position;
      return false;
    }
    const hit: GrepMatch = { ...artifact, file, at, line, ...passage(text, start, end, context) };
    let size = JSON.stringify(hit).length + 1;
    if (!answer.count && chars + size > maxChars) {
      hit.before = hit.after = "";
      size = JSON.stringify(hit).length + 1;
      if (chars + size > maxChars) {
        truncateMatch(hit, maxChars - chars - 1);
        size = JSON.stringify(hit).length + 1;
      }
    }
    if (answer.count && chars + size > maxChars) {
      continuation = position;
      answer.omitted = 1;
      return true;
    }
    chars += size;
    answer.matches.push(hit);
    answer.count++;
    return true;
  }

  if (Array.isArray(source)) {
    const filter = query.file ? fileGlob(query.file) : undefined;
    const files = filter ? source.filter(file => filter(file.path)) : source;
    extracted: for (let i = fileIndex; i < files.length; i++) {
      const { kind, path, hash, body } = files[i];
      const hash6 = hash.slice(0, 6);
      answer.scanned++;
      for (const { start, end, line } of scan(body, i === fileIndex ? offset : 0, body.length, i === fileIndex ? firstLine : 1)) {
        if (answer.omitted !== undefined) {
          answer.omitted++;
          continue;
        }
        const at = formatLocator({ scope: "text", kind, path, chars: start, hash6 });
        if (!add(path, at, line, body, start, end, [i, start, line])) break extracted;
      }
    }
  } else {
    const files = (query.file ? source.files.filter(fileGlob(query.file)) : [...source.files]).sort();
    const behind = context * 4 + 4;
    const ahead = 4 * (query.q.length + context) + 4;
    let remaining = SOURCE_SCAN_BYTES;
    files: for (let i = fileIndex; i < files.length; i++) {
      const file = files[i];
      let start = i === fileIndex ? offset : 0;
      let line = i === fileIndex ? firstLine : 1;
      let visited = false;
      for (;;) {
        const base = Math.max(0, start - behind);
        const end = start + SOURCE_WINDOW_BYTES;
        const length = end + ahead - base;
        if (remaining < length) {
          continuation ??= [i, start, line];
          break files;
        }
        const { bytes, total } = await source.read(file, base, base + length - 1);
        if (bytes.length !== Math.min(length, total - base)) throw new Error("Incomplete grep source range");
        remaining -= bytes.length;
        if (start === 0 && isBinarySourcePrefix(bytes)) {
          const skipped = { file, reason: "binary" as const };
          const size = JSON.stringify(skipped).length + 1;
          if ((answer.count || answer.skipped.length) && chars + size > maxChars) {
            continuation ??= [i, 0, 1];
            break files;
          }
          answer.skipped.push(skipped);
          chars += size;
          break;
        }
        let left = 0;
        while (base && left < 3 && continuationByte(bytes[left])) left++;
        const right = base + bytes.length === total ? bytes.length : utf8Boundary(bytes, bytes.length - 3);
        const primaryEnd = end >= total ? bytes.length : utf8Boundary(bytes, end - base);
        const { text, from, until, offsets } = textWindow(bytes, left, start - base, primaryEnd, right);
        if (!visited) answer.scanned++;
        visited = true;
        let lastIndex = from;
        let hitByte = start;
        for (const hit of scan(text, from, until, line)) {
          if (answer.omitted !== undefined) {
            answer.omitted++;
            continue;
          }
          hitByte = offsets ? start + offsets[hit.start - from] :
            hitByte + Buffer.byteLength(text.slice(lastIndex, hit.start));
          lastIndex = hit.start;
          const at = formatLocator({ scope: "source", path: file, bytes: hitByte });
          if (!add(file, at, hit.line, text, hit.start, hit.end, [i, hitByte, hit.line])) break files;
        }
        if (base + primaryEnd === total) break;
        line += countNewlines(text, from, until);
        start = base + primaryEnd;
      }
    }
  }
  if (continuation) answer.next = await cursor.encode(continuation);
  return answer;
}
