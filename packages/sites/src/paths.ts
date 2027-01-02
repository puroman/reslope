// The patterns of the rules file: `:name` stands for one part of an address and `*` at the end for everything below.
type Part = { literal: string } | { name: string } | { rest: true };
export interface Pattern { source: string; parts: Part[] }
export type Params = Record<string, string>;

const split = (path: string) => path.split("/").filter(Boolean);
/** The same address without the slash at its end. Patterns do not tell the two apart. */
export const bare = (path: string) => path.length > 1 ? path.replace(/\/$/, "") : path;
export const hasExtension = (path: string) => /\.[a-z0-9]{1,12}$/i.test(path);

/** Reads a pattern, or says what is wrong with it. */
export function pattern(source: string): Pattern | string {
  if (!source.startsWith("/")) return "must start with /";
  if (source.includes("//")) return "must not contain //";
  if (/[\0-\x20\x7f?#\\%]/.test(source)) return "must be a plain path without spaces, %, ? or #";
  const words = split(source), parts: Part[] = [], names = new Set<string>();
  for (const [index, word] of words.entries()) {
    if (word === "*") {
      if (index !== words.length - 1) return "may use * only as the last part";
      parts.push({ rest: true });
    } else if (word.startsWith(":")) {
      const name = word.slice(1);
      if (!/^[a-z][a-z0-9_]{0,63}$/i.test(name)) return `has an invalid name "${word}"`;
      if (names.has(name)) return `uses ":${name}" twice`;
      names.add(name);
      parts.push({ name });
    } else if (/[:*]/.test(word)) return `may use : and * only for a whole part, not in "${word}"`;
    else if (word.startsWith(".")) return "must not name hidden files";
    else parts.push({ literal: word });
  }
  return { source, parts };
}
export const isLiteral = ({ parts }: Pattern) => parts.every(part => "literal" in part);

export const match = (pattern: Pattern, path: string) => matched(pattern, split(path));
function matched({ parts }: Pattern, words: string[]): Params | null {
  const params: Params = {};
  for (const [index, part] of parts.entries()) {
    if ("rest" in part) {
      if (index >= words.length) return null;
      params["*"] = words.slice(index).join("/");
      return params;
    }
    const word = words[index];
    if (word === undefined || ("literal" in part && part.literal !== word)) return null;
    if ("name" in part) params[part.name] = word;
  }
  return words.length === parts.length ? params : null;
}

interface Table<T> { plain: Map<string, T>; others: T[] }
const tables = new WeakMap<object, Table<unknown>>();
/** The first of a sorted list that matches. Plain addresses are looked up, because a list can have thousands. */
export function find<T extends { pattern: Pattern }>(list: readonly T[], path: string): { one: T; params: Params } | null {
  let table = tables.get(list) as Table<T> | undefined;
  if (!table) {
    table = { plain: new Map(), others: [] };
    for (const one of list) {
      const key = split(one.pattern.source).join("/");
      if (!isLiteral(one.pattern)) table.others.push(one);
      else if (!table.plain.has(key)) table.plain.set(key, one);
    }
    tables.set(list, table);
  }
  const words = split(path), one = table.plain.get(words.join("/"));
  if (one) return { one, params: {} };
  for (const one of table.others) {
    const params = matched(one.pattern, words);
    if (params) return { one, params };
  }
  return null;
}

const rank = (part: Part) => "literal" in part ? 2 : "name" in part ? 1 : 0;
/** -1 when `a` is more specific at the first place where they differ, 1 when `b` is. */
export function compare(a: Pattern, b: Pattern) {
  for (let index = 0; index < Math.min(a.parts.length, b.parts.length); index++) {
    const difference = rank(b.parts[index]) - rank(a.parts[index]);
    if (difference) return difference;
  }
  return b.parts.length - a.parts.length;
}
/** Two patterns that both match some address, where neither is the narrower one everywhere. Nobody could tell which of them answers. */
export function ambiguous(a: Pattern, b: Pattern) {
  let first = false, second = false;
  for (let index = 0; ; index++) {
    const one = a.parts[index], two = b.parts[index];
    if (!one && !two) return first === second;
    if (!one || !two) {
      // A * needs at least one part, so it never meets the end of the other pattern.
      return false;
    }
    if ("rest" in one || "rest" in two) {
      if ("rest" in one && "rest" in two) return first === second;
      if ("rest" in one) second = true; else first = true;
      return first && second;
    }
    if ("literal" in one && "literal" in two) {
      if (one.literal !== two.literal) return false;
    } else if ("literal" in one) first = true;
    else if ("literal" in two) second = true;
  }
}
/** Puts the values of a match into a target. They are encoded, so a value never adds a host, a query or another part. */
export function fill(target: string, params: Params) {
  return target.replace(/(?<=\/):([a-z][a-z0-9_]*)|(?<=\/)\*$/gi, (word, name: string | undefined) =>
    (params[name ?? "*"] ?? word).split("/").map(word => encodeURIComponent(word.toWellFormed())).join("/"));
}
