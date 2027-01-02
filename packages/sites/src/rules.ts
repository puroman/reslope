// Reads reslope.site.json and checks it against the files of its version. The same check runs at the upload, at publishing and when a host name is switched on.
import { hostname } from "@reslope/contracts/hosted-sites";
import { reservedPath } from "./files";
import { ambiguous, bare, compare, fill, find, hasExtension, isLiteral, match, pattern, type Pattern } from "./paths";
import { refusedSource, type Directive } from "./policy";
import { rulesSchema, type Collection, type Field, type Route, type RulesFile } from "./schema";

export const RULES_FILE = "reslope.site.json";
const MAX_BYTES = 1024 * 1024, MOST_ADDRESSES = 3000;
export interface Issue { field: string; message: string }
interface Listed { pattern: Pattern }
export interface SiteRoute extends Route { pattern: Pattern; index: number }
export interface Redirect { pattern: Pattern; to: string; status: 301 | 302 | 307 | 308 }
export interface SiteRules extends Omit<RulesFile, "routes" | "redirects" | "gone"> {
  routes: SiteRoute[]; redirects: Redirect[]; gone: Listed[]; preserved: Listed[]; noindexed: Listed[];
  files: ReadonlySet<string>;
}
/** What every record has without declaring it. */
export const SYSTEM_FIELDS = ["id", "locale", "createdAt", "updatedAt", "publishedAt"];
export const languages = (rules: Pick<RulesFile, "site">) => rules.site.locales ? [rules.site.locales.default, ...rules.site.locales.others] : [];

/** How the language of a record is stored. The main language is the empty text, so a site that gets a second one keeps its records. Null for a language that the site does not have. */
export function storedLocale(rules: Pick<RulesFile, "site">, locale?: string): string | null {
  const { locales, language } = rules.site, main = locales?.default ?? language;
  return !locale || locale === main ? "" : locales?.others.includes(locale) ? locale : null;
}
export const spokenLocale = (rules: Pick<RulesFile, "site">, stored: string) => stored || (rules.site.locales?.default ?? rules.site.language ?? "");

const hidden = (path: string) => path.split("/").some(part => part.startsWith(".") || !part);
const unsafe = (path: string) => path.startsWith("/") || path.includes("\\") || /[\0-\x1f\x7f]/.test(path) || hidden(path);

export function readRules(source: string | null, files: Iterable<string>, app?: string): { rules: SiteRules } | { issues: Issue[] } {
  const issues: Issue[] = [], all = new Set(files);
  let raw: unknown = { schemaVersion: 1 };
  if (source !== null) {
    if (source.length > MAX_BYTES) return { issues: [{ field: "", message: `${RULES_FILE} is larger than 1 MB.` }] };
    try { raw = JSON.parse(source.replace(/^\uFEFF/, "")); } catch (error) { return { issues: [{ field: "", message: `${RULES_FILE} is not valid JSON: ${(error as Error).message}` }] }; }
  }
  const parsed = rulesSchema.safeParse(raw);
  if (!parsed.success) return { issues: parsed.error.issues.slice(0, 50).map(({ path, message }) => ({ field: path.map(String).join("."), message })) };
  const rules = parsed.data, say = (field: string, message: string) => { issues.push({ field, message }); };
  const read = (source: string, field: string): Pattern | null => {
    const result = pattern(source);
    if (typeof result !== "string") {
      if (!reservedPath(source)) return result;
      say(field, `${source} starts with a word that Reslope keeps for itself.`);
      return null;
    }
    say(field, `"${source}" ${result}.`);
    return null;
  };
  const exists = (path: string, field: string) => {
    if (unsafe(path) || path === RULES_FILE) say(field, `"${path}" is not a file that a site can use.`);
    else if (!all.has(path)) say(field, `The version has no file ${path}.`);
  };

  const { site, seo } = rules, root = rules.static.root.replace(/\/$/, "");
  if (unsafe(root)) say("static.root", "must be a folder of the version, such as public. The whole version cannot be served.");
  if (rules.static.index.includes("/") || unsafe(rules.static.index)) say("static.index", "must be the name of a file.");
  if (site.canonicalHost && hostname(site.canonicalHost) !== site.canonicalHost) say("site.canonicalHost", "must be a host name in lower case, without a port.");
  const locales = languages(rules);
  if (new Set(locales).size !== locales.length) say("site.locales", "names a language twice.");
  if (site.locales?.fallback && !locales.includes(site.locales.fallback)) say("site.locales.fallback", "must be one of the languages of the site.");

  for (const [name, collection] of Object.entries(rules.collections)) checkCollection(name, collection, rules.plugins, say);
  if (new Set(rules.plugins).size !== rules.plugins.length) say("plugins", "names a plugin twice.");

  const routes: SiteRoute[] = [];
  for (const [index, route] of rules.routes.entries()) {
    const field = `routes.${index}`, targets = [route.file, route.template, route.dir].filter(Boolean);
    if (targets.length !== 1) say(field, "needs exactly one of file, template and dir.");
    if (route.locale && !locales.includes(route.locale) && route.locale !== site.language) say(`${field}.locale`, "must be one of the languages of the site.");
    if (route.locales && (!locales.length || route.locale)) say(`${field}.locales`, "needs site.locales, and no locale of its own.");
    checkRecords(rules, route, field, say);
    for (const [path, locale] of route.locales && locales.length ? locales.map(code => [code === site.locales!.default ? route.path : bare(`/${code}${route.path}`), code] as const) : [[route.path, route.locale] as const]) {
      const own = read(path, `${field}.path`);
      if (!own) continue;
      const translated = (file?: string) => file?.replaceAll("{locale}", locale ?? "{locale}");
      const one: SiteRoute = { ...route, file: translated(route.file), template: translated(route.template), locale, pattern: own, index };
      if (one.file) exists(one.file, `${field}.file`);
      if (one.template) exists(one.template, `${field}.template`);
      if (route.dir) {
        const dir = route.dir.replace(/\/$/, "");
        if (unsafe(dir)) say(`${field}.dir`, `"${route.dir}" is not a folder that a site can use.`);
        else if (![...all].some(path => path.startsWith(dir + "/"))) say(`${field}.dir`, `The version has no files in ${dir}.`);
        if (!("rest" in (own.parts.at(-1) ?? {}))) say(`${field}.path`, "must end in /* for a folder.");
        one.dir = dir;
      } else if (own.parts.some(part => "rest" in part)) say(`${field}.path`, "may end in * only for a folder.");
      if (one.file && !isLiteral(own)) say(`${field}.path`, "must be one address, because a file is one page.");
      routes.push(one);
    }
    if (route.cache && !route.dir && !route.file) say(`${field}.cache`, "is only for files.");
  }
  const generated = [
    ...(seo.sitemap === "generated" ? [["/sitemap.xml", "seo.sitemap"]] : []), ...(seo.robots === "generated" ? [["/robots.txt", "seo.robots"]] : []),
    ...seo.rss.map(({ path }, index) => [path, `seo.rss.${index}.path`]), ...Object.entries(rules.collections).flatMap(([name, { json }]) => json ? [[json, `collections.${name}.json`]] : []),
  ];
  const addresses = routes.map(route => ({ pattern: route.pattern, field: `routes.${route.index}.path` }));
  for (const [path, field] of generated) {
    const own = read(path, field);
    if (!own) continue;
    if (!isLiteral(own)) say(field, "must be one address without : and *.");
    addresses.push({ pattern: own, field });
    if (seo.staticFiles === "error" && all.has(root + path)) say(field, `The version also has the file ${root}${path}. Remove it, or set seo.staticFiles to replace or static.`);
  }
  if (addresses.length > MOST_ADDRESSES) say("routes", `are more than ${MOST_ADDRESSES.toLocaleString("en")} addresses, with each language counted.`);
  else for (const [index, one] of addresses.entries()) {
    const other = addresses.slice(0, index).find(earlier => ambiguous(earlier.pattern, one.pattern));
    if (other) say(one.field, `${one.pattern.source} and ${other.pattern.source} match the same addresses.`);
  }
  for (const [index, feed] of seo.rss.entries()) {
    const field = `seo.rss.${index}`, collection = own(rules.collections, feed.collection);
    if (!collection?.public) say(`${field}.collection`, "must be a public collection.");
    else if (feed.filter) checkFilter(collection, feed.filter, `${field}.filter`, [], say);
    if (feed.locale && !locales.includes(feed.locale)) say(`${field}.locale`, "must be one of the languages of the site.");
  }
  for (const [name, { json, public: open }] of Object.entries(rules.collections)) if (json && !open) say(`collections.${name}.json`, "is only for a public collection.");

  if (rules.notFound) {
    const { template, file } = rules.notFound;
    if (!template === !file) say("notFound", "needs exactly one of template and file.");
    exists(template ?? file ?? "", "notFound");
  }
  for (const [name, sources] of Object.entries(rules.csp) as [Directive, string[]][]) {
    if (sources.includes("'none'") && sources.length > 1) say(`csp.${name}`, "'none' stands alone.");
    if (name === "style-src" && sources.includes("'unsafe-inline'") && rules.inlineStyles === "hashes") say("csp.style-src", "'unsafe-inline' does nothing next to hashes. Choose one of them.");
    for (const source of sources) {
      const refused = refusedSource(name, source, app);
      if (refused) say(`csp.${name}`, refused + ".");
    }
  }
  const patterns = (sources: string[], field: string) => sources.flatMap((source, index) => { const own = read(source, `${field}.${index}`); return own ? [{ pattern: own }] : []; });
  const result: SiteRules = {
    ...rules, static: { ...rules.static, root }, files: all, routes: routes.sort((a, b) => compare(a.pattern, b.pattern)),
    gone: patterns(rules.gone, "gone"), preserved: patterns(site.preserveTrailingSlash, "site.preserveTrailingSlash"), noindexed: patterns(rules.indexing.noindex, "indexing.noindex"),
    redirects: [],
  };
  checkRedirects(result, rules, read, say);
  return issues.length ? { issues: issues.slice(0, 50) } : { rules: result };
}
type Say = (field: string, message: string) => void;
/** Names come from a file, so the ones that every object has must not count. */
export const own = <T>(record: Record<string, T>, name: string): T | undefined => Object.hasOwn(record, name) ? record[name] : undefined;

function checkCollection(name: string, collection: Collection, plugins: string[], say: Say) {
  const field = `collections.${name}`, fields = Object.keys(collection.fields);
  if (fields.length > 200) say(`${field}.fields`, "may have up to 200 fields.");
  if (collection.public && !collection.publicFields.length) say(`${field}.publicFields`, "must name the fields that visitors may see.");
  for (const wanted of collection.publicFields) {
    if (!own(collection.fields, wanted) && !SYSTEM_FIELDS.includes(wanted)) say(`${field}.publicFields`, `"${wanted}" is not a field of the collection.`);
  }
  const slugs = fields.filter(name => collection.fields[name].type === "slug");
  if (slugs.length > 1 || (slugs.length && slugs[0] !== "slug")) say(`${field}.fields`, `has one field of the type slug at most, with the name "slug".`);
  for (const reserved of ["id", "locale", "createdAt", "updatedAt"]) if (own(collection.fields, reserved)) say(`${field}.fields.${reserved}`, "is set by Reslope and cannot be declared.");
  const published = own(collection.fields, "publishedAt");
  if (published && published.type !== "date") say(`${field}.fields.publishedAt`, "must be a date.");
  const slug = own(collection.fields, "slug");
  if (slug && (slug.type !== "slug" || !slug.required)) say(`${field}.fields.slug`, `must have the type slug and be required.`);
  const nested = (fields: Record<string, Field>, path: string, depth: number) => {
    for (const [name, one] of Object.entries(fields)) {
      if (depth > 1 && one.type === "slug") say(`${path}.${name}`, "a slug belongs to the record itself.");
      if (depth > 5) { say(`${path}.${name}`, "is nested too deeply."); return; }
      if (one.type === "custom" && !plugins.includes(one.use.split("/")[0])) say(`${path}.${name}`, `needs "${one.use.split("/")[0]}" in plugins.`);
      if (one.type === "object") nested(one.fields, `${path}.${name}.fields`, depth + 1);
      if (one.type === "list") nested({ of: one.of }, `${path}.${name}`, depth + 1);
    }
  };
  nested(collection.fields, `${field}.fields`, 1);
}

const isPublic = (collection: Collection, name: string) => collection.publicFields.includes(name);
const names = (route: Route) => [...route.path.matchAll(/\/:([a-z][a-z0-9_]*)/gi)].map(found => found[1]);
function checkFilter(collection: Collection, filter: NonNullable<Route["filter"]>, field: string, params: string[], say: Say) {
  const type = own(collection.fields, filter.field)?.type;
  if (!isPublic(collection, filter.field) || !type) return say(`${field}.field`, `"${filter.field}" must be a public field.`);
  if ((filter.op === "array-contains") !== (type === "strings")) say(`${field}.op`, type === "strings" ? "must be array-contains for a list of words." : "array-contains needs a field of the type strings.");
  if (["object", "list", "markdown", "custom"].includes(type)) say(`${field}.field`, `cannot filter by a field of the type ${type}.`);
  if (typeof filter.value === "string" && filter.value.startsWith(":") && !params.includes(filter.value.slice(1))) say(`${field}.value`, `"${filter.value}" is not a part of the path.`);
}
function checkRecords(rules: RulesFile, route: Route, field: string, say: Say) {
  const params = names(route), rest = ["lookup", "filter", "orderBy", "pagination"] as const;
  if (!route.collection) {
    for (const name of rest) if (route[name]) say(`${field}.${name}`, "needs a collection.");
    if (params.length) say(`${field}.path`, "has a name in it, so it needs a collection.");
    return;
  }
  const collection = own(rules.collections, route.collection);
  if (!route.template) say(`${field}.collection`, "needs a template.");
  if (!collection?.public) return say(`${field}.collection`, `"${route.collection}" must be a public collection of this file.`);
  const used = new Set<string>();
  if (route.lookup) {
    if (!own(collection.fields, "slug") || route.lookup !== "slug" || !isPublic(collection, "slug")) say(`${field}.lookup`, `must be "slug", and the collection needs a required public field slug.`);
    if (!params.includes(route.lookup)) say(`${field}.path`, `needs the part :${route.lookup}.`);
    used.add(route.lookup);
    for (const name of ["filter", "orderBy", "pagination"] as const) if (route[name]) say(`${field}.${name}`, "is for a list, and lookup shows one record.");
  }
  if (route.filter) {
    checkFilter(collection, route.filter, `${field}.filter`, params, say);
    used.add(String(route.filter.value).slice(1));
  }
  const unused = params.find(name => !used.has(name));
  if (unused) say(`${field}.path`, `:${unused} is used by neither lookup nor filter.`);
  if (route.orderBy) {
    const [name] = route.orderBy, type = own(collection.fields, name)?.type;
    if (!isPublic(collection, name) && name !== "publishedAt") say(`${field}.orderBy`, `"${name}" must be a public field.`);
    if (type && ["object", "list", "strings", "markdown", "custom"].includes(type)) say(`${field}.orderBy`, `cannot order by a field of the type ${type}.`);
  }
}

const SAMPLE = "x";
function checkRedirects(result: SiteRules, rules: RulesFile, read: (source: string, field: string) => Pattern | null, say: Say) {
  const hosts = new Set(rules.redirectHosts), seen = new Map<string, number>();
  for (const [index, { from, to, status }] of rules.redirects.entries()) {
    const field = `redirects.${index}`, own = read(from, `${field}.from`);
    if (!own) continue;
    const params = new Set(own.parts.flatMap(part => "name" in part ? [":" + part.name] : "rest" in part ? ["*"] : []));
    const wrong = target(to, params, hosts);
    if (wrong) say(`${field}.to`, wrong);
    const key = own.parts.map(part => "literal" in part ? "=" + part.literal : "name" in part ? ":" : "*").join("/");
    if (seen.has(key)) say(`${field}.from`, `${from} is already redirected by redirects.${seen.get(key)}.`);
    seen.set(key, index);
    if (!wrong) result.redirects.push({ pattern: own, to, status });
  }
  result.redirects.sort((a, b) => compare(a.pattern, b.pattern));
  for (const [index, { from }] of rules.redirects.entries()) {
    const start = from.replace(/(?<=\/):[a-z][a-z0-9_]*|(?<=\/)\*$/gi, SAMPLE);
    if (redirected(result, start) === "loop") say(`redirects.${index}`, `${from} leads back to itself or never ends.`);
  }
}
function target(to: string, params: Set<string>, hosts: Set<string>): string | null {
  const unknown = (to.match(/(?<=\/):[a-z][a-z0-9_]*|(?<=\/)\*$/gi) ?? []).find(word => !params.has(word));
  if (unknown) return `"${unknown}" is not a part of the old address.`;
  if (/[\0-\x20\x7f\\]/.test(to)) return "must not contain spaces or \\.";
  if (to.startsWith("/")) return to.startsWith("//") ? "must not start with //." : null;
  const url = URL.parse(to);
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port) return "must be a path of this site or an https address.";
  return hosts.has(url.hostname) ? null : `${url.hostname} must be listed in redirectHosts.`;
}

/** The address with the slash that the rules want, or null when it has it already. */
export function slashed(rules: SiteRules, path: string): string | null {
  if (path === "/") return null;
  const open = path.endsWith("/"), plain = bare(path), { root, index } = rules.static;
  const directory = rules.files.has(`${root}${plain}/${index}`) && !find(rules.routes, plain);
  const preserved = !!find(rules.preserved, plain);
  if (preserved || rules.site.trailingSlash === "ignore") return directory && !open ? plain + "/" : null;
  if (hasExtension(plain)) return null;
  const wanted = rules.site.trailingSlash === "always" ? plain + "/" : plain;
  return wanted === path ? null : wanted;
}

export interface Moved { to: string; status: 301 | 302 | 307 | 308 }
/** Follows redirects and the rule for slashes to the last address, so a browser makes one step. */
export function redirected(rules: SiteRules, path: string): Moved | "loop" | null {
  let at = path, query = "", status: Moved["status"] | null = null;
  for (let step = 0; step < 10; step++) {
    const match = find(rules.redirects, bare(at)), found = match?.one;
    const next = match ? fill(match.one.to, match.params) : slashed(rules, at);
    if (next === null) return status === null ? null : { to: encodeURI(at).replace(/[?#]/g, encodeURIComponent) + query, status };
    const way = found?.status ?? 301, temporary = way === 302 || way === 307;
    status = status === null || (temporary && (status === 301 || status === 308)) ? way : status;
    if (!next.startsWith("/")) return { to: next, status };
    const [, where, rest] = /^([^?#]*)(.*)$/.exec(next)!;
    if (found) query = rest || query;
    try { at = decodeURIComponent(where); } catch { return "loop"; }
    if (found && bare(at) === bare(path)) return "loop";
  }
  return "loop";
}
/** Whether an address keeps its slash or not, for canonical links and the sitemap. */
export const canonicalPath = (rules: SiteRules, path: string) => slashed(rules, path) ?? path;
