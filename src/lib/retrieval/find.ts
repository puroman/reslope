import { formatLocator, type Hit } from "@reslope/contracts/retrieval";
import { retrievalLimits } from "@/lib/config";
import { rbacQuery } from "@/lib/db";
import { contentCandidates, loadSearchBodies, type ContentCandidate, type SearchFile } from "@/lib/db-content-search";
import type { ListViewer, SearchFilters, SearchToken } from "@/lib/metadata-model";
import { cutText, queryTokens, tokenize } from "./tokens";
import { policy } from "@/lib/settings";
import { decodeTokenOffsets } from "./extract/characters";
import { rankedWindows, type RankedWindow } from "./scan";

const SCAN_BYTES = 8_000_000;

type RankedHit = ContentCandidate & Pick<Hit, "matches" | "matched" | "missing">;
type ScoredPassage = { file: SearchFile; window: RankedWindow; snippet: string };

const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const score = ({ file, window }: ScoredPassage) =>
  (window.words + window.density) * (file.kind === "meta" ? 10 : 1);
const comparePassages = (a: ScoredPassage, b: ScoredPassage) =>
  b.window.phrases - a.window.phrases || score(b) - score(a) ||
  compareText(a.file.path, b.file.path) || a.window.start - b.window.start;

export async function rankContent(
  viewer: ListViewer | undefined, query: string, limit: number, passages: number, filters: SearchFilters,
): Promise<RankedHit[]> {
  const terms = queryTokens(query);
  if (!terms.length) return [];
  const candidates = await contentCandidates(rbacQuery, viewer, terms, Math.min(60, limit * 3), filters,
    retrievalLimits.searchSourceFiles, policy.anonymousSites !== "read-only");
  const bodies = await loadSearchBodies(rbacQuery, scanPlan(candidates));
  const quoted = [...query.matchAll(/"([^"]+)"/g)].map(part => part[1].trim()).filter(Boolean);
  const phrase = query.trim().replace(/\s+/g, " ");
  const phrases = quoted.length ? [...new Set(quoted)] : terms.length > 1 ? [phrase] : [];
  const scan = matchingSpans(terms);
  const labels = new Map<string, string>();
  for (const word of query.matchAll(/[\p{L}\p{N}_][\p{L}\p{N}\p{M}_]*/gu)) {
    for (const token of tokenize(word[0])) if (!isCjkTerm(token)) labels.set(token, word[0]);
  }
  const excerpts = new Map<string, Omit<ScoredPassage, "file">[]>();
  const scored = candidates.map(candidate => {
    const passagesFound: ScoredPassage[] = [];
    for (const file of candidate.files) {
      const body = bodies.get(file.hash);
      if (body === undefined) continue;
      let cached = excerpts.get(file.hash);
      if (!cached) {
        const text = cutText(body, file.chars);
        cached = selectWindows(text, rankedWindows(text, scan(text), phrases), Math.max(1, passages));
        excerpts.set(file.hash, cached);
      }
      passagesFound.push(...cached.map(excerpt => ({ file, ...excerpt })));
    }
    return { candidate, passages: passagesFound.sort(comparePassages) };
  });
  return scored
    .sort((a, b) => Number(b.candidate.terms.length === terms.length) - Number(a.candidate.terms.length === terms.length) ||
      a.candidate.lifecycleRank - b.candidate.lifecycleRank ||
      (b.passages[0]?.window.phrases ?? 0) - (a.passages[0]?.window.phrases ?? 0) ||
      (b.passages[0] ? score(b.passages[0]) : 0) - (a.passages[0] ? score(a.passages[0]) : 0) ||
      b.candidate.updatedAt - a.candidate.updatedAt || compareText(a.candidate.slug, b.candidate.slug))
    .map(({ candidate, passages: excerpts }): RankedHit => {
      const covered = new Set(candidate.terms);
      const missing = terms.flatMap((term, i) => covered.has(i) ? [] : [labels.get(term.text) ?? termLabel(term)]);
      return {
        ...candidate, matched: missing.length ? "partial" : "all", ...(missing.length ? { missing } : {}),
        matches: excerpts.slice(0, passages).map(({ file, window, snippet }) => ({
          at: formatLocator({ scope: "text", kind: file.kind, path: file.path, chars: window.start, hash6: file.hash.slice(0, 6) }),
          file: file.path, source: file.kind, snippet,
        })),
      };
    });
}

function selectWindows(text: string, windows: RankedWindow[], limit: number) {
  const selected: Omit<ScoredPassage, "file">[] = [];
  for (const window of windows) {
    if (selected.some(({ window: other }) => other.start < window.end && window.start < other.end)) continue;
    selected.push({ window, snippet: text.slice(window.start, window.end) });
    if (selected.length === limit) break;
  }
  return selected;
}

function scanPlan(candidates: ContentCandidate[]) {
  const lengths = new Map<string, number>();
  let remaining = SCAN_BYTES;
  for (const { files } of candidates) {
    for (const file of files) {
      const prior = lengths.get(file.hash) ?? 0;
      if (prior >= file.chars) continue;
      const bytes = file.bodyBytes;
      const chars = bytes <= remaining ? file.chars : Math.floor(remaining / 4);
      if (chars <= prior) continue;
      lengths.set(file.hash, chars);
      remaining -= Math.min(bytes, chars * 4);
    }
  }
  return lengths;
}

function matchingSpans(terms: SearchToken[]) {
  const exact = new Map(terms.map((term, i) => [term.text, i]));
  const prefixes = new Map(terms.flatMap((term, i) => term.prefix ? [[term.text, i] as const] : []));
  return function* (text: string) {
    const cache = new Map<string, number[]>();
    const decoded = decodeTokenOffsets(text);
    for (const match of decoded.text.matchAll(/[\p{L}\p{N}_][\p{L}\p{N}\p{M}_]*/gu)) {
      const run = match[0];
      let hits = cache.get(run);
      if (!hits) {
        hits = [...new Set(tokenize(run).flatMap(token => {
          const ids = [exact.get(token), prefixes.get(token.slice(0, 6))];
          return ids.filter(id => id !== undefined);
        }))];
        if (cache.size < 4096 && run.length < 128) cache.set(run, hits);
      }
      if (!hits.length) continue;
      if (hits.some(i => isCjkTerm(terms[i].text))) {
        const points = [...run];
        let start = match.index;
        for (let i = 0; i < points.length; i++) {
          const pair = points[i] + (points[i + 1] ?? "");
          const tokens = tokenize(pair);
          const found = hits.filter(id => isCjkTerm(terms[id].text) &&
            tokens.some(token => terms[id].prefix ? token.startsWith(terms[id].text) : token === terms[id].text));
          if (found.length) yield { start: decoded.original(start), end: decoded.original(start + pair.length), terms: found };
          start += points[i].length;
        }
      } else {
        yield { start: decoded.original(match.index), end: decoded.original(match.index + run.length), terms: hits };
      }
    }
  };
}

const isCjkTerm = (term: string) => /^z(?:[0-9a-f]{5}){1,2}$/.test(term);
function termLabel(term: SearchToken) {
  if (!isCjkTerm(term.text)) return term.text;
  return term.text.slice(1).match(/.{5}/g)!.map(hex => String.fromCodePoint(parseInt(hex, 16))).join("");
}
