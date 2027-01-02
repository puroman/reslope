// Tells whether a site shows the same as the website that it takes the place of.
import { defaultTreeAdapter as tree, serialize, type DefaultTreeAdapterTypes as Dom } from "parse5";
import { digest, elements, read, textOf } from "./html";

export interface Answer { status: number; type: string; location: string | null; noindex: boolean; body: Uint8Array }
/** What is kept of one answer. `content` is a hash of everything that the server may not change. */
export interface Seen {
  status: number; type: string; location: string | null; noindex: boolean; title: string | null; description: string | null; canonical: string | null;
  content: string; bytes: number;
}
export interface Difference { field: string; source: string | number | boolean | null; site: string | number | boolean | null }

/** What a page says about itself is kept and told, so it has an end. */
const short = (value: string) => value.length > 1000 ? value.slice(0, 1000) + "…" : value;
const hex = async (data: string | Uint8Array) => Array.from(await digest(data), byte => byte.toString(16).padStart(2, "0")).join("");
const attribute = (element: Dom.Element, name: string) => element.attrs.find(one => one.name === name)?.value;
const essence = (type: string) => type.split(";")[0].trim().toLowerCase().replace(/^(?:application|text)\/(?:x-)?javascript$/, "text/javascript").replace(/^application\/xml$/, "text/xml");
/** Address and query on one of the host names that belong together, and the whole address elsewhere. */
function within(address: string, base: URL, hosts: ReadonlySet<string>) {
  const url = URL.parse(address, base);
  return !url ? address : hosts.has(url.host) || url.host === base.host ? url.pathname + url.search : url.href;
}

/** `hosts` are the names of both websites. Addresses on them are compared without the name. */
export async function look(answer: Answer, address: URL, hosts: ReadonlySet<string>): Promise<{ seen: Seen; links: string[] }> {
  const type = essence(answer.type), links = new Set<string>(), title = null, description = null, canonical = null;
  const link = (value: string | undefined) => { const url = value && URL.parse(value, address); if (url && url.origin === address.origin && url.href.length < 2000) links.add(url.pathname + url.search); };
  const seen: Seen = { status: answer.status, type, location: answer.location && short(within(answer.location, address, hosts)), noindex: answer.noindex, title, description, canonical, content: "", bytes: answer.body.length };
  const text = () => new TextDecoder().decode(answer.body);
  if (answer.location) link(answer.location);
  if (type === "text/css") for (const [, , found] of text().matchAll(/url\(\s*(["']?)([^"')]+)\1\s*\)/g)) link(found);
  if (type === "text/xml" && /<(?:urlset|sitemapindex)\b/.test(text())) {
    // The server writes this list itself. What counts is that it names the same pages.
    const pages = [...text().matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map(([, found]) => found.replaceAll("&amp;", "&"));
    pages.forEach(page => link(page));
    return { seen: { ...seen, content: ["pages", ...pages.map(page => within(page, address, hosts)).sort()].join(" ") }, links: [...links] };
  }
  if (address.pathname === "/robots.txt" && answer.status === 200) {
    const lines = text().split("\n").map(line => line.trim()).filter(line => line && !line.startsWith("#")).map(line => line.replace(/^(sitemap:\s*)(.*)$/i, (_, name: string, page: string) => name.toLowerCase() + within(page, address, hosts)));
    return { seen: { ...seen, content: "robots " + lines.join("\n") }, links: [...links] };
  }
  if (type !== "text/html") return { seen: { ...seen, content: await hex(answer.body) }, links: [...links] };
  const page = read(text()), changeable: Dom.Element[] = [];
  let inHead = true;
  for (const element of elements(page)) {
    const { tagName } = element, rel = attribute(element, "rel")?.toLowerCase().split(/\s+/) ?? [], name = attribute(element, "name")?.toLowerCase();
    if (tagName === "body") inHead = false;
    if (inHead) {
      if (tagName === "title") seen.title ??= short(textOf(element).trim());
      if (tagName === "meta" && name === "description") seen.description ??= short(attribute(element, "content") ?? "");
      if (tagName === "meta" && name === "robots" && /noindex/i.test(attribute(element, "content") ?? "")) seen.noindex = true;
      if (tagName === "link" && rel.includes("canonical")) seen.canonical ??= short(within(attribute(element, "href") ?? "", address, hosts));
      if (["title", "meta"].includes(tagName) || rel.some(one => ["canonical", "alternate"].includes(one)) || attribute(element, "type") === "application/ld+json") changeable.push(element);
    }
    if (!rel.some(one => ["canonical", "alternate", "preconnect", "dns-prefetch"].includes(one))) link(attribute(element, "href"));
    for (const from of ["src", "poster"]) link(attribute(element, from));
    for (const part of (attribute(element, "srcset") ?? attribute(element, "imagesrcset") ?? "").split(/,\s+/)) link(part.trim().split(/\s+/)[0] || undefined);
  }
  // The title, the description and what is for search engines and shared links can be written by the server, and are compared by themselves or not at all.
  for (const element of changeable) tree.detachNode(element);
  for (const element of elements(page)) if (element.tagName === "head") for (const child of [...element.childNodes]) if (tree.isTextNode(child) && !child.value.trim()) tree.detachNode(child);
  return { seen: { ...seen, content: await hex(serialize(page)) }, links: [...links] };
}

/** What a visitor or a search engine would miss. Something that only the site has is no difference, such as a canonical address. */
export function differences(source: Seen, site: Seen, staging: boolean): Difference[] {
  const found: Difference[] = [], note = (field: string, a: Difference["source"], b: Difference["site"]) => { if (a !== b) found.push({ field, source: a, site: b }); };
  // A staging address is closed to search engines on purpose.
  if (staging && /^(?:robots|pages) /.test(source.content)) return found;
  note("status", source.status, site.status);
  if (found.length) return found;
  note("location", source.location, site.location);
  // The words on an error page and on a redirect belong to the server.
  if (source.status !== 200) return found;
  note("type", source.type, site.type);
  for (const field of ["title", "description", "canonical"] as const) if (source[field] !== null) note(field, source[field], site[field]);
  if (!staging && source.type === "text/html") note("noindex", source.noindex, site.noindex);
  const listed = new Set(site.content.split(" "));
  if (source.content.startsWith("pages ") ? source.content.split(" ").some(page => !listed.has(page)) : source.content !== site.content) note("content", source.content, site.content);
  return found;
}
