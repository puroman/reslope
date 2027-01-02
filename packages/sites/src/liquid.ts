// Runs the templates of a version. They have values, loops and filters, and no way to a file, to the network or to code of this server.
import { Drop, Liquid, type Context } from "liquidjs";
import type { PublicMedia } from "@reslope/contracts/hosted-sites";
import { safeLink } from "./fields";
import { escapeHtml, markdown, picture, pictureOf, Safe, scriptJson } from "./markup";
import { prepare, TemplateError, type Prepared, type Read } from "./templates";

const SECONDS = 2, TURNS = 20_000, MOST = 5 * 1024 * 1024;
/** The filters of Liquid that do nothing but reckon with what they get. */
const FILTERS = ["abs", "append", "at_least", "at_most", "capitalize", "ceil", "compact", "concat", "date", "default", "divided_by", "downcase", "first", "floor", "join", "last", "lstrip", "map", "minus", "modulo", "plus",
  "prepend", "remove", "remove_first", "replace", "replace_first", "reverse", "round", "rstrip", "size", "slice", "sort", "split", "strip", "times", "truncate", "truncatewords", "uniq", "upcase", "where"];
/** What one page may use, and what its filters need to know. */
export interface Work { media: Map<string, PublicMedia>; turns: number; written: number }
const WORK = Symbol("work");
type Filter = { context: Context };
const workOf = (filter: unknown) => ((filter as Filter).context.globals as Record<symbol, Work>)[WORK];

const plain = (value: unknown): string => value === null || value === undefined ? "" : Array.isArray(value) ? value.map(plain).join("") : value instanceof Safe ? value.html : typeof value === "object" ? "" : String(value);
const unpacked = (value: unknown): unknown => value instanceof Safe ? value.html : value;
function count(filter: unknown, text: string) {
  if ((workOf(filter).written += text.length) > MOST) throw new Error("The page is larger than 5 MB.");
  return text;
}
const own: Record<string, (this: unknown, value: unknown, ...rest: unknown[]) => unknown> = {
  markdown(value) { return markdown(plain(value), workOf(this).media); },
  json: value => scriptJson(unpacked(value)),
  picture(value, sizes, loading) { return picture(value, workOf(this).media, { sizes: plain(sizes) || undefined, eager: loading === "eager" }); },
  // For a part of a path as well as for a query, where a + would mean different things.
  url_encode: value => encodeURIComponent(plain(value).toWellFormed()),
  media(value) { return pictureOf(value, workOf(this).media); },
  media_url(value) { return pictureOf(value, workOf(this).media)?.url ?? ""; },
  __text(value) { return count(this, value instanceof Safe ? value.html : escapeHtml(plain(value))); },
  __attribute(value) { return count(this, escapeHtml(plain(value))); },
  __address(value) { const text = plain(value).trim(); return count(this, safeLink(text) || /^[?#][^\0-\x20\\]*$/.test(text) ? escapeHtml(text) : ""); },
  // An empty one would leave //, and the next value would name another host.
  __path(value) { return count(this, escapeHtml(plain(value).replace(/^[\s/\\]+/, "") || ".")); },
  __json(value) { return count(this, value instanceof Safe && /^[[{"\dtfn-]/.test(value.html) && isJson(value.html) ? value.html : scriptJson(unpacked(value)).html); },
  __turn(_, size) {
    const work = workOf(this);
    if (++work.turns > TURNS) throw new Error(`The loops of the page have more than ${TURNS.toLocaleString("en")} turns.`);
    if ((work.written += Number(size)) > MOST) throw new Error("The page is larger than 5 MB.");
    return "";
  },
};
/** Of the values that count as HTML, only JSON made by this file may enter a script. */
const isJson = (text: string) => { if (/[<>&]/.test(text)) return false; try { JSON.parse(text); return true; } catch { return false; } };

/** `collections.posts` in a template: read when a template asks for it. */
export class Collections extends Drop {
  constructor(private readonly load: (name: string) => Promise<unknown>) { super(); }
  liquidMethodMissing(name: string | number) { return this.load(String(name)); }
}

export interface Template { seo: boolean; render(values: Record<string, unknown>, media: Map<string, PublicMedia>): Promise<string> }
export async function template(entry: string, locale: string, read: Read): Promise<Template> {
  return engine(entry, locale, await prepare(entry, read));
}
function engine(entry: string, locale: string, { files, seo }: Prepared): Template {
  const liquid = new Liquid({
    templates: files, cache: true, relativeReference: false, extname: "", dynamicPartials: true, strictFilters: true, ownPropertyOnly: true,
    locale: locale || "en", timezoneOffset: 0, renderLimit: SECONDS * 1000, memoryLimit: 50_000_000,
  });
  for (const name of Object.keys(liquid.filters)) if (!FILTERS.includes(name)) delete liquid.filters[name];
  for (const [name, filter] of Object.entries(own)) liquid.registerFilter(name, filter);
  for (const file of Object.keys(files)) {
    try { liquid.parseFileSync(file); } catch (error) { throw new TemplateError(file, lineOf(error), messageOf(error)); }
  }
  return {
    seo,
    async render(values, media) {
      const work: Work = { media, turns: 0, written: 0 };
      try { return await liquid.renderFile(entry, values, { globals: { [WORK]: work } }) as string; }
      catch (error) { throw new TemplateError((error as { token?: { file?: string } }).token?.file ?? entry, lineOf(error), messageOf(error)); }
    },
  };
}
const messageOf = (error: unknown) => (error as Error).message.split("\n")[0].replace(/, (?:file|line):?.*$/, "").replace(/^ENOENT.*$/, "A file is missing.").replace(/template render limit exceeded/, `The page takes more than ${SECONDS} seconds.`);
const lineOf = (error: unknown) => Number(/line:(\d+)/.exec((error as Error).message)?.[1]) || null;
