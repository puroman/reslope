function fold(text: string): string {
  return text.toLowerCase().replaceAll("ς", "σ");
}

export function countNewlines(text: string, from: number, until: number): number {
  let lines = 0;
  for (let i = from; i < until; i++) {
    if (text.charCodeAt(i) === 10) lines++;
  }
  return lines;
}

function pairBoundary(text: string, offset: number, direction: -1 | 1): number {
  const next = text.charCodeAt(offset);
  return next >= 0xdc00 && next <= 0xdfff ? offset + direction : offset;
}

export function passage(text: string, start: number, end: number, context: number) {
  const left = pairBoundary(text, Math.max(0, start - context), 1);
  const right = pairBoundary(text, Math.min(text.length, end + context), -1);
  return { before: text.slice(left, start), match: text.slice(start, end), after: text.slice(end, right) };
}

export function literalScanner(query: string, caseSensitive: boolean) {
  const needle = caseSensitive ? query : fold(query);

  return function* scan(text: string, from: number, until: number, firstLine: number) {
    const haystack = caseSensitive ? text : fold(text);
    let offsets: Int32Array | undefined;
    if (haystack.length !== text.length) {
      offsets = new Int32Array(haystack.length + 1).fill(-1);
      let folded = 0;
      let original = 0;
      for (const character of text) {
        offsets[folded] = original;
        folded += fold(character).length;
        original += character.length;
      }
      offsets[folded] = original;
    }

    let line = firstLine;
    let last = from;
    let search = offsets ? fold(text.slice(0, from)).length : from;
    for (let hit = haystack.indexOf(needle, search); hit >= 0; hit = haystack.indexOf(needle, search)) {
      const start = offsets ? offsets[hit] : hit;
      const end = offsets ? offsets[hit + needle.length] : hit + needle.length;
      if (start >= until) break;
      search = hit + 1;
      if (start < 0 || end < 0) continue;
      line += countNewlines(text, last, start);
      last = start;
      yield { start, end, line };
    }
  };
}

export function fileGlob(pattern: string): (file: string) => boolean {
  const segments = pattern.split("/");
  return file => {
    const parts = file.split("/");
    let previous = new Array<boolean>(parts.length + 1).fill(false);
    previous[0] = true;
    for (const segment of segments) {
      const next = new Array<boolean>(parts.length + 1).fill(false);
      if (segment === "**") next[0] = previous[0];
      for (let i = 1; i <= parts.length; i++) {
        next[i] = segment === "**" ? previous[i] || next[i - 1]
          : previous[i - 1] && segmentMatches(segment, parts[i - 1]);
      }
      previous = next;
    }
    return previous[parts.length];
  };
}

function segmentMatches(pattern: string, segment: string): boolean {
  let offset = 0;
  let star = -1;
  let retry = 0;
  for (let i = 0; i < segment.length;) {
    if (pattern[offset] === "*") {
      star = offset++;
      retry = i;
    } else if (pattern[offset] === "?" || pattern[offset] === segment[i]) {
      offset++;
      i++;
    } else if (star >= 0) {
      offset = star + 1;
      i = ++retry;
    } else {
      return false;
    }
  }
  return /^\**$/.test(pattern.slice(offset));
}

const PASSAGE_CHARS = 240;

export interface RankedWindow {
  start: number;
  end: number;
  words: number;
  density: number;
  phrases: number;
}

export function rankedWindows(
  text: string, spans: Iterable<{ start: number; end: number; terms: number[] }>, phrases: string[],
): RankedWindow[] {
  const regions = new Map<number, RankedWindow>();
  const queue: { start: number; end: number; terms: number[] }[] = [];
  const counts = new Map<number, number>();
  let head = 0;
  let occurrences = 0;
  function keep(window: RankedWindow) {
    const bucket = Math.floor(window.start / PASSAGE_CHARS);
    const prior = regions.get(bucket);
    if (!prior || compareWindows(window, prior) < 0) regions.set(bucket, window);
  }
  for (const span of spans) {
    queue.push(span);
    for (const term of span.terms) counts.set(term, (counts.get(term) ?? 0) + 1);
    occurrences += span.terms.length;
    while (head + 1 < queue.length && span.end - queue[head].start > PASSAGE_CHARS) {
      for (const term of queue[head++].terms) {
        const count = counts.get(term)! - 1;
        if (count) counts.set(term, count);
        else counts.delete(term);
        occurrences--;
      }
    }
    const start = queue[head].start;
    const width = Math.min(PASSAGE_CHARS, span.end - start);
    const left = pairBoundary(text, Math.max(0, start - Math.floor((PASSAGE_CHARS - width) / 2)), 1);
    const right = pairBoundary(text, Math.min(text.length, left + PASSAGE_CHARS), -1);
    keep({ start: left, end: right, words: counts.size,
      density: occurrences / Math.max(24, width), phrases: 0 });
    if (head >= 512) {
      queue.splice(0, head);
      head = 0;
    }
  }
  for (const phrase of phrases) {
    for (const { start, end } of literalScanner(phrase, false)(text, 0, text.length, 1)) {
      const prior = regions.get(Math.floor(start / PASSAGE_CHARS));
      const left = pairBoundary(text, Math.max(0, start - 20), 1);
      const right = pairBoundary(text, Math.min(text.length, left + PASSAGE_CHARS), -1);
      keep({ start: left, end: right, words: prior?.words ?? 0, density: prior?.density ?? 0, phrases: 1 });
    }
  }
  return [...regions.values()].sort(compareWindows);
}

export function compareWindows(a: RankedWindow, b: RankedWindow): number {
  return b.phrases - a.phrases || b.words - a.words || b.density - a.density || a.start - b.start;
}
