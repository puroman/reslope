// What an address of a site opens, in this order: redirects, the slash at the end, pages that are gone, routes, files of the static root.
import { bare, hasExtension, match, type Params } from "./paths";
import { requestPath } from "./files";
import { canonicalPath, own, redirected, type Moved, type SiteRoute, type SiteRules } from "./rules";

export type Generated = { kind: "sitemap" } | { kind: "robots" } | { kind: "feed"; index: number } | { kind: "json"; collection: string };
export type Answer =
  | { kind: "redirect" } & Moved
  | { kind: "gone" } | { kind: "missing" }
  | { kind: "file"; file: string; immutable: boolean; route: SiteRoute | null }
  | { kind: "template"; template: string; route: SiteRoute; params: Params }
  | { kind: "media"; path: string }
  | Generated;

const MISSING: Answer = { kind: "missing" };
/** `path` comes from `requestPath`, decoded and checked. */
export function resolve(rules: SiteRules, path: string): Answer {
  if (/^\/_media\//.test(path)) return { kind: "media", path: path.slice(8) };
  const moved = redirected(rules, path);
  if (moved === "loop") return MISSING;
  if (moved) return { kind: "redirect", ...moved };
  const plain = bare(path);
  if (rules.gone.some(one => match(one, plain))) return { kind: "gone" };
  const made = generated(rules, path);
  if (made) return made;
  for (const route of rules.routes) {
    const params = match(route.pattern, plain);
    if (!params) continue;
    if (route.template) return { kind: "template", template: route.template, route, params };
    if (route.file) return { kind: "file", file: route.file, immutable: route.cache === "immutable", route };
    // A folder answers for everything below it, so what it lacks is not looked up anywhere else.
    return fileAt(rules, route.dir!, "/" + params["*"] + (path.endsWith("/") ? "/" : ""), route) ?? MISSING;
  }
  return fileAt(rules, rules.static.root, path, null) ?? MISSING;
}

/** Whether an address of a record opens a file of this version. */
export const servesFile = (rules: SiteRules, address: string) => {
  const path = requestPath(address.replace(/#.*$/, ""));
  return path !== null && resolve(rules, path).kind === "file";
};

function fileAt(rules: SiteRules, root: string, path: string, route: SiteRoute | null): Answer | null {
  const named = root + path, options = path.endsWith("/") ? [named + rules.static.index] : hasExtension(path) ? [named] : [named, `${named}/${rules.static.index}`];
  const file = options.find(name => rules.files.has(name));
  return file === undefined || file.split("/").some(part => part.startsWith(".")) ? null : { kind: "file", file, immutable: route?.cache === "immutable", route };
}

function generated(rules: SiteRules, path: string): Generated | null {
  // With `static`, a file of the version wins over what would be made here.
  const open = (path: string) => rules.seo.staticFiles !== "static" || !rules.files.has(rules.static.root + path);
  if (!open(path)) return null;
  if (/^\/sitemap(-\d{1,4})?\.xml$/.test(path) && rules.seo.sitemap === "generated") return { kind: "sitemap" };
  if (path === "/robots.txt" && rules.seo.robots === "generated") return { kind: "robots" };
  const feed = rules.seo.rss.findIndex(one => one.path === path);
  if (feed >= 0) return { kind: "feed", index: feed };
  const collection = Object.keys(rules.collections).find(name => own(rules.collections, name)!.json === path);
  return collection === undefined ? null : { kind: "json", collection };
}

/** Whether search engines may list an address. */
export const indexed = (rules: SiteRules, path: string) => rules.indexing.default === "index" && !rules.noindexed.some(one => match(one, bare(path)));
/** The addresses of the pages that are files, for the sitemap. A file that a route already shows is listed once. */
export function staticPages(rules: SiteRules): string[] {
  const { root, index } = rules.static, pages = new Set<string>(), shown = new Set<string>();
  for (const route of rules.routes) if (route.file && /\.html?$/i.test(route.file)) { pages.add(canonicalPath(rules, route.pattern.source)); shown.add(route.file); }
  for (const file of rules.files) {
    if (!file.startsWith(root + "/") || !/\.html?$/i.test(file) || shown.has(file)) continue;
    const path = file.slice(root.length), folder = path.endsWith("/" + index) ? path.slice(0, -index.length) : null;
    const address = folder === null ? path : canonicalPath(rules, folder), answer = resolve(rules, address);
    if (answer.kind === "file" && answer.file === file) pages.add(address);
  }
  return [...pages].filter(path => indexed(rules, path)).sort();
}
