// Makes the pages that are not files: templates with published records, and the lists for search engines, feed readers and programs. All of them read the same published records.
import type { PublicMedia, PublicRecord, RecordAnswer, RecordQuery } from "@reslope/contracts/hosted-sites";
import { addressOf, type Data } from "./fields";
import { Collections, template, type Template } from "./liquid";
import { escapeHtml } from "./markup";
import { bare, fill, isLiteral, type Params } from "./paths";
import { indexed, staticPages, type Generated } from "./resolve";
import { canonicalPath, languages, own, spokenLocale, storedLocale, type SiteRoute, type SiteRules } from "./rules";
import type { Filter, Feed } from "./schema";
import { aboutRecord, asHtml, headOf, type About, type Head, type PageInfo } from "./seo";

/** What a page may read: files of the one version that was approved, and published records with their public fields. */
export interface Source {
  file(path: string): Promise<Uint8Array | null>;
  records(query: RecordQuery): Promise<RecordAnswer | null>;
  /** When the version was made, for pages that are files. */
  modified?: string;
}
export interface Place {
  rules: SiteRules; source: Source;
  /** https:// and the main host name of the site. */
  origin: string;
  noindex: boolean;
}
export type Made = { kind: "page"; html: string; head: Head | null; lang: string; noindex: boolean } | { kind: "moved"; to: string } | { kind: "missing" };
const MISSING: Made = { kind: "missing" }, MOST_PAGES = 1000;

/** A record as a template and a program see it. */
export const view = (rules: SiteRules, { id, collection, slug, locale, createdAt, updatedAt, publishedAt, data }: PublicRecord): Data & { url: string | null } =>
  ({ publishedAt, ...data, id, slug, locale, createdAt, updatedAt, url: addressOf(rules, collection, slug, storedLocale(rules, locale) ?? "") });

/** The page that `?page=` asks for. The first one has no number in its address. */
export function numberOf(query: URLSearchParams): number | "first" | null {
  const value = query.get("page");
  return value === null ? 1 : value === "1" ? "first" : /^[1-9]\d{0,3}$/.test(value) && +value <= MOST_PAGES ? +value : null;
}
const filled = (words: string | undefined, params: Params) => words?.replace(/:([a-z][a-z0-9_]*)/gi, (word, name: string) => params[name] ?? word);
function filterFor(rules: SiteRules, collection: string, filter: Filter | undefined, params: Params): RecordQuery["filter"] {
  if (!filter) return;
  const given = typeof filter.value === "string" && filter.value.startsWith(":") ? params[filter.value.slice(1)] : filter.value, type = own(rules.collections, collection)?.fields[filter.field]?.type;
  return { ...filter, value: typeof given !== "string" ? given : type === "number" ? Number(given) : type === "boolean" ? given === "true" : given };
}

const compiled = new WeakMap<SiteRules, Map<string, Promise<Template>>>();
function templateOf({ rules, source }: Place, file: string, lang: string): Promise<Template> {
  const known = compiled.get(rules) ?? new Map<string, Promise<Template>>(), key = `${lang} ${file}`;
  compiled.set(rules, known);
  let found = known.get(key);
  if (!found) {
    found = template(file, lang, async path => {
      const bytes = rules.files.has(path) ? await source.file(path) : null;
      return bytes && new TextDecoder().decode(bytes);
    });
    found.catch(() => known.delete(key));
    known.set(key, found);
  }
  return found;
}
const spoken = (rules: SiteRules, locale?: string) => spokenLocale(rules, storedLocale(rules, locale) ?? "");
const home = (rules: SiteRules, locale?: string) => locale && locale !== rules.site.locales?.default && rules.site.locales ? `/${locale}` : "/";

/** The titles of the pages above an address, as far as the rules give them one. */
function trailOf(rules: SiteRules, path: string, title: string, locale?: string) {
  const start = home(rules, locale), words = bare(path).split("/").filter(Boolean), trail = [{ title: rules.site.name ?? "Home", path: canonicalPath(rules, start) }];
  for (let count = 1; count < words.length; count++) {
    const above = "/" + words.slice(0, count).join("/"), route = rules.routes.find(one => isLiteral(one.pattern) && bare(one.pattern.source) === above);
    if (route?.title && above !== start) trail.push({ title: route.title, path: canonicalPath(rules, above) });
  }
  return [...trail, { title, path }];
}
const feedsOf = (rules: SiteRules, lang: string) => rules.seo.rss.filter(feed => !feed.locale || feed.locale === lang).map(feed => ({
  path: feed.path, title: feed.title ?? rules.site.name ?? "News", type: `application/${feed.format}+xml`,
}));
/** The same page in the other languages of the site. Of a record, only those that are published. */
function translationsOf(rules: SiteRules, route: SiteRoute | null, item: PublicRecord | null, params: Params) {
  if (item) return item.translations.flatMap(({ locale, slug }) => {
    const path = addressOf(rules, item.collection, slug, storedLocale(rules, locale) ?? "");
    return path ? [{ lang: locale, path }] : [];
  });
  if (!route?.locales) return [];
  return rules.routes.filter(one => one.index === route.index).map(one => ({ lang: one.locale!, path: canonicalPath(rules, bare(fill(one.pattern.source, params))) })).sort((a, b) => languages(rules).indexOf(a.lang) - languages(rules).indexOf(b.lang));
}

/** The tags for a page that is a file. `written` is what the file says about itself. */
export function headOfFile(place: Place, path: string, route: SiteRoute | null, written: About, noindex: boolean): Head {
  const { rules, origin } = place, lang = route?.locale ?? rules.site.language ?? rules.site.locales?.default ?? "";
  const about = [{ title: route?.title, description: route?.description, image: route?.image }, written], title = route?.title ?? written.title;
  return headOf({
    rules, origin, path: canonicalPath(rules, path), about, lang, home: bare(path) === home(rules, route?.locale), noindex, media: new Map(), schemaType: route?.schemaType,
    translations: translationsOf(rules, route, null, {}), feeds: feedsOf(rules, lang), trail: route?.title && title ? trailOf(rules, path, title, route.locale) : [],
  });
}

export async function renderTemplate(place: Place, file: string, route: SiteRoute | null, path: string, params: Params, query: URLSearchParams, status = 200): Promise<Made> {
  const { rules, source, origin } = place, media = new Map<string, PublicMedia>(), { site } = rules;
  const read = async (query: RecordQuery) => {
    const answer = await source.records(query);
    for (const [id, one] of Object.entries(answer?.media ?? {})) media.set(id, one);
    return answer;
  };
  let item: PublicRecord | null = null, items: PublicRecord[] = [], total = 0, number = 1, size = 0;
  if (route?.collection && route.lookup) {
    const answer = await read({ collection: route.collection, locale: route.locale, slug: params[route.lookup], limit: 1, offset: 0 });
    if (answer?.moved) {
      const to = addressOf(rules, route.collection, answer.moved, storedLocale(rules, route.locale) ?? "");
      if (to) return { kind: "moved", to };
    }
    item = answer?.items[0] ?? null;
    if (!item) return MISSING;
  } else if (route?.collection) {
    const asked = route.pagination ? numberOf(query) : 1;
    if (asked === "first") return { kind: "moved", to: path };
    if (asked === null) return MISSING;
    number = asked;
    size = route.pagination?.pageSize ?? 100;
    const answer = await read({ collection: route.collection, locale: route.locale, filter: filterFor(rules, route.collection, route.filter, params), orderBy: route.orderBy, limit: size, offset: (number - 1) * size });
    items = answer?.items ?? [];
    total = answer?.total ?? 0;
    if (!items.length && number > 1) return MISSING;
  }
  // A page in one language can show an article that only exists in another one.
  const lang = item?.locale || spoken(rules, route?.locale), record = item && view(rules, item), about = item && aboutRecord(item.data);
  const own = record?.url ?? path, address = number > 1 ? `${own}?page=${number}` : own, noindex = place.noindex || status !== 200 || !indexed(rules, path) || !!about?.noindex;
  const described: About = { title: filled(route?.title, params), description: filled(route?.description, params), image: route?.image }, title = about?.title ?? described.title, translations = translationsOf(rules, route, item, params);
  const info: PageInfo = {
    rules, origin, path: address, about: [...(about ? [about] : []), described], lang, home: bare(path) === home(rules, route?.locale), noindex, media, schemaType: route?.schemaType, record: item && { publishedAt: item.publishedAt, updatedAt: item.updatedAt, author: item.data.author },
    translations, feeds: feedsOf(rules, lang), trail: title && status === 200 ? trailOf(rules, own, title, route?.locale) : [],
  };
  const head = headOf(info), made = await templateOf(place, file, lang), pages = Math.max(1, Math.ceil(total / (size || 1))), link = (number: number) => number < 1 || number > Math.min(pages, MOST_PAGES) ? null : number === 1 ? path : `${path}?page=${number}`;
  const html = await made.render({
    site: { name: site.name ?? "", description: site.description ?? "", url: origin, language: site.language ?? "", locales: languages(rules).map(lang => ({ lang, url: canonicalPath(rules, home(rules, lang)) })) },
    page: { url: head.canonical, path, title: head.title, description: head.description, lang, status, translations: translations.map(({ lang, path }) => ({ lang, url: path })) },
    params, record, records: items.map(one => view(rules, one)), seo: asHtml(head),
    pagination: { page: number, pages, size, total, previous: link(number - 1), next: link(number + 1) },
    collections: new Collections(async name => (await read({ collection: name, locale: route?.locale, limit: 100, offset: 0 }))?.items.map(one => view(rules, one)) ?? []),
  }, media);
  return { kind: "page", html, head: made.seo ? null : head, lang, noindex };
}

interface Entry { path: string; modified?: string }
const BATCH = 500, MOST_ENTRIES = 500_000;
/** Every address that search engines may list. */
async function entriesOf({ rules, source }: Place): Promise<Entry[]> {
  const found = new Map<string, string | undefined>(), add = (path: string, modified?: string) => { if (found.size < MOST_ENTRIES && indexed(rules, path) && (found.get(path) ?? "") <= (modified ?? "")) found.set(path, modified); };
  for (const path of staticPages(rules)) add(path, source.modified);
  const routes = rules.routes.filter(route => route.template);
  for (const route of routes) if (!route.collection) add(canonicalPath(rules, route.pattern.source), source.modified);
  for (const collection of new Set(routes.flatMap(route => route.collection ?? []))) {
    const mine = routes.filter(route => route.collection === collection), lists = mine.filter(route => !route.lookup), open = own(rules.collections, collection)!.publicFields;
    const fields = ["seo", ...lists.flatMap(route => route.filter?.field ?? [])].filter(name => open.includes(name));
    for (const locale of new Set(mine.map(route => route.locale))) {
      const here = lists.filter(route => route.locale === locale), language = spoken(rules, locale);
      let newest: string | undefined;
      for (let offset = 0, more = true; more; offset += BATCH) {
        const items = (await source.records({ collection, locale, fields, orderBy: ["id", "asc"], limit: BATCH, offset }))?.items ?? [];
        more = items.length === BATCH;
        for (const item of items) {
          const about = aboutRecord(item.data), stored = storedLocale(rules, item.locale) ?? "";
          newest = newest && newest > item.updatedAt ? newest : item.updatedAt;
          const path = item.locale === language && !about.noindex && !about.canonical ? addressOf(rules, collection, item.slug, stored) : null;
          if (path) add(path, item.updatedAt);
          for (const route of here) for (const path of listed(rules, route, item.data)) add(path, item.updatedAt);
        }
      }
      for (const route of here) if (isLiteral(route.pattern)) add(canonicalPath(rules, route.pattern.source), newest ?? source.modified);
    }
  }
  return [...found].map(([path, modified]) => ({ path, modified })).sort((a, b) => a.path < b.path ? -1 : 1);
}
/** The lists of a route such as /blog/tag/:tag that show this record. */
function listed(rules: SiteRules, route: SiteRoute, data: Data): string[] {
  const { filter } = route, name = typeof filter?.value === "string" && filter.value.startsWith(":") ? filter.value.slice(1) : null, value = filter && own(data, filter.field);
  if (!name || value === undefined) return [];
  return (Array.isArray(value) ? value : [value]).filter(one => /^[^./\\][^/\\]*$/.test(String(one))).map(one => canonicalPath(rules, bare(fill(route.pattern.source, { [name]: String(one) }))));
}

const xml = (text: string) => escapeHtml(text.toWellFormed().replace(/[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")), XML = '<?xml version="1.0" encoding="UTF-8"?>\n', FILE = 50_000;
const element = (name: string, text: string | undefined) => text ? `<${name}>${xml(text)}</${name}>` : "";
export interface Document { type: string; body: string }

export async function generate(place: Place, made: Generated, path: string, query: URLSearchParams): Promise<Document | null> {
  const { rules, source, origin } = place, at = (path: string) => new URL(path, origin).href;
  if (made.kind === "robots") {
    const sitemap = rules.seo.sitemap === "generated" || rules.files.has(`${rules.static.root}/sitemap.xml`);
    return { type: "text/plain; charset=utf-8", body: `User-agent: *\nAllow: /\n${sitemap && !place.noindex ? `\nSitemap: ${at("/sitemap.xml")}\n` : ""}` };
  }
  if (made.kind === "sitemap") {
    const entries = await entriesOf(place), part = Number(/-(\d+)\.xml$/.exec(path)?.[1] ?? 0), parts = Math.ceil(entries.length / FILE), type = "application/xml; charset=utf-8", space = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';
    if (part ? parts < 2 || part > parts : false) return null;
    const line = (name: string, path: string, modified?: string) => `<${name}>${element("loc", at(path))}${element("lastmod", modified)}</${name}>`;
    if (!part && parts > 1) return { type, body: `${XML}<sitemapindex ${space}>\n${Array.from({ length: parts }, (_, index) => line("sitemap", `/sitemap-${index + 1}.xml`)).join("\n")}\n</sitemapindex>\n` };
    return { type, body: `${XML}<urlset ${space}>\n${entries.slice(Math.max(0, part - 1) * FILE, Math.max(1, part) * FILE).map(one => line("url", one.path, one.modified)).join("\n")}\n</urlset>\n` };
  }
  if (made.kind === "feed") return feed(place, rules.seo.rss[made.index]);
  const number = numberOf(query), size = Math.min(100, Number(/^\d{1,3}$/.exec(query.get("pageSize") ?? "20")?.[0]) || 20), locale = query.get("locale") ?? undefined;
  if (number === null || (locale !== undefined && storedLocale(rules, locale) === null)) return null;
  const page = number === "first" ? 1 : number, answer = await source.records({ collection: made.collection, locale, limit: size, offset: (page - 1) * size });
  if (!answer) return null;
  const items = answer.items.map(one => { const { url, ...rest } = view(rules, one); return { ...rest, url: url && at(url) }; });
  const media = Object.fromEntries(Object.entries(answer.media ?? {}).map(([id, one]) => [id, { ...one, url: at(one.url), variants: one.variants.map(two => ({ ...two, url: at(two.url) })) }]));
  return { type: "application/json", body: JSON.stringify({ items, media, page, pageSize: size, total: answer.total, next: page * size < answer.total && page < MOST_PAGES ? page + 1 : null }) };
}

async function feed({ rules, source, origin }: Place, { path, collection, limit, format, title, description, filter, locale }: Feed): Promise<Document> {
  const at = (path: string) => new URL(path, origin).href, language = spoken(rules, locale), answer = await source.records({ collection, locale, filter: filterFor(rules, collection, filter, {}), limit, offset: 0 });
  // A translation that does not exist is not news in this language.
  const items = (answer?.items ?? []).filter(one => one.locale === language).map(one => ({ ...aboutRecord(one.data), id: one.id, url: addressOf(rules, collection, one.slug, storedLocale(rules, one.locale) ?? ""), publishedAt: one.publishedAt, updatedAt: one.updatedAt }));
  const name = title ?? rules.site.name ?? URL.parse(origin)!.hostname, about = description ?? rules.site.description ?? name, updated = items.map(one => one.updatedAt).sort().at(-1) ?? source.modified ?? "1970-01-01T00:00:00.000Z";
  const start = at(canonicalPath(rules, home(rules, locale)));
  if (format === "atom") return { type: "application/atom+xml; charset=utf-8", body: `${XML}<feed xmlns="http://www.w3.org/2005/Atom"${language ? ` xml:lang="${xml(language)}"` : ""}>\n${element("title", name)}${element("subtitle", about)}<id>${xml(at(path))}</id><link rel="self" href="${xml(at(path))}"/><link href="${xml(start)}"/>${element("updated", updated)}<author>${element("name", rules.site.name ?? name)}</author>\n${items.map(one =>
    `<entry>${element("title", one.title ?? one.id)}<id>${xml(one.url ? at(one.url) : `urn:reslope:${one.id}`)}</id>${one.url ? `<link href="${xml(at(one.url))}"/>` : ""}${element("published", one.publishedAt)}${element("updated", one.updatedAt)}${element("summary", one.description)}</entry>`).join("\n")}\n</feed>\n` };
  return { type: "application/rss+xml; charset=utf-8", body: `${XML}<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>\n${element("title", name)}${element("link", start)}${element("description", about)}${element("language", language)}<atom:link href="${xml(at(path))}" rel="self" type="application/rss+xml"/>${element("lastBuildDate", new Date(updated).toUTCString())}\n${items.map(one =>
    `<item>${element("title", one.title ?? one.id)}${element("link", one.url ? at(one.url) : undefined)}<guid isPermaLink="${one.url ? "true" : "false"}">${xml(one.url ? at(one.url) : one.id)}</guid>${element("pubDate", new Date(one.publishedAt).toUTCString())}${element("description", one.description)}</item>`).join("\n")}\n</channel></rss>\n` };
}

/** Refuses a version with a template that could not be shown. Every fault is named at once. */
export async function checkTemplates(rules: SiteRules, file: Source["file"]): Promise<{ field: string; message: string }[]> {
  const issues = new Map<string, string>(), source: Source = { file, records: async () => null }, templates = new Set([...rules.routes.flatMap(route => route.template ?? []), ...(rules.notFound?.template ? [rules.notFound.template] : [])]);
  for (const name of templates) await templateOf({ rules, source, origin: "", noindex: false }, name, "").catch(error => issues.set((error as Error).message, name));
  return [...issues].slice(0, 20).map(([message, field]) => ({ field, message }));
}
