// Reads the files, records and media of a site version. The callers have decided what may be read: what visitors see, or what a preview shows.
import type { RecordAnswer, RecordQuery } from "@reslope/contracts/hosted-sites";
import { config } from "./config";
import { rbacQuery } from "./db";
import { mediaByIds, publicMedia, shownAt } from "./hosted-sites/media";
import { publicRecords, type Shown } from "./hosted-sites/public-records";
import { readMedia } from "./site-media";
import { assetsOf, isMedia, spokenLocale, storedLocale, versionRules } from "./site-rules";
import { getStorage } from "./storage";

export interface SiteFile { bytes: Uint8Array | null; part?: [start: number, end: number]; total?: number }
const PART = 16 * 1024 * 1024;
/** One range, cut to a size that fits in memory. Anything that is not one range gets the whole file, as the standard allows. */
export function partOf(range: string, total: number): [number, number] | "outside" | null {
  const found = /^bytes=(\d{0,15})-(\d{0,15})$/.exec(range.trim());
  if (!found || (!found[1] && !found[2])) return null;
  const start = found[1] ? Number(found[1]) : Math.max(0, total - Number(found[2])), end = Math.min(found[1] && found[2] ? Number(found[2]) : total - 1, total - 1, start + PART - 1);
  return start >= total || end < start ? "outside" : [start, end];
}

/** Records of a public collection with their public fields. `shown` is for a preview, which shows other revisions than visitors get.
 * `official` is the version that decides what is public now. A link to an older one still works, but it shows no field that was made private since. */
export async function readRecords(site: string, version: string, query: RecordQuery, { shown, official = version }: { shown?: Shown; official?: string } = {}): Promise<RecordAnswer | null> {
  const rules = await versionRules(site, version), collection = Object.hasOwn(rules.collections, query.collection) ? rules.collections[query.collection] : undefined, locale = storedLocale(rules, query.locale);
  if (!collection?.public || locale === null) return null;
  const { collections } = official === version ? rules : await versionRules(site, official), now = Object.hasOwn(collections, query.collection) ? collections[query.collection] : undefined;
  if (!now?.public) return null;
  const fallback = rules.site.locales?.fallback, other = fallback === undefined ? null : storedLocale(rules, fallback);
  const answer = await publicRecords(rbacQuery, site, query, { postgres: config.dbDriver === "postgres", locale, fallback: other === locale ? null : other, fields: collection.publicFields.filter(name => now.publicFields.includes(name)), declared: Object.keys(collection.fields), spoken: stored => spokenLocale(rules, stored) }, shown);
  const ids = [...new Set(answer.items.flatMap(({ data }) => assetsOf(collection, data, true).filter(isMedia)))];
  return ids.length ? { ...answer, media: Object.fromEntries(Array.from(await mediaByIds(rbacQuery, site, ids), ([id, media]) => [id, publicMedia(media)])) } : answer;
}
/** The file, or one part of it. */
async function part(total: () => Promise<number>, read: (range?: [number, number]) => Promise<Uint8Array>, range: string | null | undefined): Promise<SiteFile> {
  if (!range) return { bytes: await read() };
  const size = await total(), wanted = partOf(range, size);
  if (wanted === "outside") return { bytes: null, total: size };
  return wanted ? { bytes: await read(wanted), part: wanted, total: size } : { bytes: await read() };
}
export async function readFile(site: string, version: string, path: string, range?: string | null): Promise<SiteFile | null> {
  const storage = getStorage();
  if (await storage.stat(site, version, path) !== "file") return null;
  return part(async () => await storage.sizeOf(site, version, path) ?? 0, async one => one ? (await storage.readRange(site, version, path, ...one)).bytes : storage.read(site, version, path), range);
}
/** An object of the media store. Visitors get it only while something published shows it. */
export async function readObject(site: string, path: string, range?: string | null, drafts = false): Promise<SiteFile | null> {
  const shown = await shownAt(rbacQuery, site, path, drafts);
  if (!shown) return null;
  const { media, width } = shown, smaller = media.variants.reduce((sum, one) => sum + one.bytes, 0);
  return part(async () => width ? media.variants.find(one => one.width === width)!.bytes : media.bytes - smaller, async one => (await readMedia(media, width, one)).bytes, range);
}
