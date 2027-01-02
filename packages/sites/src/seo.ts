// The tags for search engines and shared links: one title, one description and one canonical address for each page.
import type { Data } from "./fields";
import { elements, read, styleHashes, textOf, type Element } from "./html";
import { escapeHtml, pictureOf, Safe, scriptJson, tag, type MediaMap } from "./markup";
import { own, type SiteRules } from "./rules";

/** What a page says about itself before the defaults of the site are added. The first value that exists counts. */
export interface About {
  title?: string; description?: string; image?: unknown; imageAlt?: string; canonical?: string;
  /** The title is complete, because the page itself wrote it. */
  whole?: boolean;
}
export interface PageInfo {
  rules: SiteRules; origin: string;
  /** The address of the page with its slash and its query, as it should be found. */
  path: string;
  about: About[];
  lang: string; home: boolean; noindex: boolean; media: MediaMap;
  /** Type of schema.org, for a route that names one. */
  schemaType?: string;
  record?: { publishedAt: string; updatedAt: string; author?: unknown } | null;
  translations: { lang: string; path: string }[];
  feeds: { path: string; title: string; type: string }[];
  /** The pages above this one, from the first page on. */
  trail: { title: string; path: string }[];
}
export interface Head { title: string; description: string; canonical: string; html: string }

const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : undefined;
/** What a published record says about its page, from its public fields alone. */
export function aboutRecord(data: Data): About & { noindex: boolean } {
  const seo = own(data, "seo"), more = seo && typeof seo === "object" && !Array.isArray(seo) ? seo as Data : {};
  const canonical = text(own(more, "canonical"));
  return {
    title: text(own(more, "title")) ?? text(own(data, "title")), description: text(own(more, "description")) ?? text(own(data, "description")), image: text(own(more, "image")) ?? text(own(data, "image")),
    canonical: canonical && URL.parse(canonical)?.protocol === "https:" ? canonical : undefined, noindex: own(more, "noindex") === true,
  };
}
export const suffixOf = (rules: SiteRules) => rules.seo.titleSuffix ?? (rules.site.name ? ` · ${rules.site.name}` : "");

export function headOf({ rules, origin, path, about, lang, home, noindex, media, schemaType, record, translations, feeds, trail }: PageInfo): Head {
  const { site } = rules, first = <K extends keyof About>(name: K) => about.find(one => one[name] !== undefined)?.[name];
  const titled = about.find(one => one.title), name = titled?.title ?? site.name ?? URL.parse(origin)!.hostname, suffix = suffixOf(rules);
  const title = home || titled?.whole || !titled || name === site.name || name.endsWith(suffix) ? name : name + suffix, description = first("description") ?? site.description ?? "";
  const absolute = (address: string) => new URL(address, origin).href, canonical = first("canonical") ?? absolute(path);
  const image = pictureOf(first("image"), media) ?? pictureOf(site.image, media), alt = first("imageAlt") ?? image?.alt, article = /Article|BlogPosting/.test(schemaType ?? "");
  const property = (key: string, content: string | number | null | undefined) => content ? tag("meta", { property: key, content }) : "", meta = (key: string, content: string) => content ? tag("meta", { name: key, content }) : "";
  const data: object[] = [];
  const context = { "@context": "https://schema.org" }, publisher = site.name && { "@type": "Organization", name: site.name, url: absolute("/") };
  if (home) data.push({ ...context, "@type": "WebSite", name: site.name ?? name, url: canonical, ...(description && { description }), ...(lang && { inLanguage: lang }) });
  else if (schemaType) data.push({
    ...context, "@type": schemaType, ...(article ? { headline: name, mainEntityOfPage: canonical } : { name, url: canonical }), ...(description && { description }), ...(image && { image: [absolute(image.url)] }), ...(lang && { inLanguage: lang }),
    ...(article && record && { datePublished: record.publishedAt, dateModified: record.updatedAt }), ...(article && text(record?.author) && { author: { "@type": "Person", name: text(record?.author) } }), ...(article && publisher && { publisher }),
  });
  if (trail.length > 1) data.push({ ...context, "@type": "BreadcrumbList", itemListElement: trail.map((one, index) => ({ "@type": "ListItem", position: index + 1, name: one.title, item: absolute(one.path) })) });
  const main = site.locales?.default, standard = translations.find(one => one.lang === main);
  const html = [
    `<title>${escapeHtml(title)}</title>`, meta("description", description), noindex ? meta("robots", "noindex") : "", tag("link", { rel: "canonical", href: canonical }),
    ...(translations.length > 1 ? [...translations.map(one => tag("link", { rel: "alternate", hreflang: one.lang, href: absolute(one.path) })), standard ? tag("link", { rel: "alternate", hreflang: "x-default", href: absolute(standard.path) }) : ""] : []),
    ...feeds.map(feed => tag("link", { rel: "alternate", type: feed.type, title: feed.title, href: feed.path })),
    property("og:type", article ? "article" : "website"), property("og:title", name), property("og:description", description), property("og:url", canonical), property("og:site_name", site.name), property("og:locale", /^[a-z]+-[A-Z]{2}$/.test(lang) ? lang.replace("-", "_") : ""),
    ...(image ? [property("og:image", absolute(image.url)), property("og:image:width", image.width), property("og:image:height", image.height), property("og:image:alt", alt)] : []),
    ...(article && record ? [property("article:published_time", record.publishedAt), property("article:modified_time", record.updatedAt)] : []),
    meta("twitter:card", image ? "summary_large_image" : "summary"), ...data.map(one => `<script type="application/ld+json">${scriptJson(one)}</script>`),
  ].filter(Boolean).join("\n");
  return { title, description, canonical, html };
}

const attribute = (element: Element, name: string) => element.attrs.find(one => one.name === name)?.value;
const MANAGED = /^(?:og:(?:type|title|description|url|site_name|locale|image(?::(?:url|secure_url|width|height|alt|type))?)|article:(?:published|modified)_time|twitter:(?:card|title|description|image(?::alt)?|url)|description)$/i;
type Reading = ReturnType<typeof readPage>;
/** Reads a page once, for its own words, the place of its head and its styles. */
export function readPage(html: string) {
  const document = read(html, true), all = [...elements(document)], root = all.find(one => one.tagName === "html"), head = all.find(one => one.tagName === "head"), inHead = head ? head.childNodes.filter((node): node is Element => "tagName" in node) : [];
  const meta = (key: string) => inHead.map(one => one.tagName === "meta" && [attribute(one, "name"), attribute(one, "property")].some(name => name?.toLowerCase() === key) ? attribute(one, "content") : undefined).find(Boolean);
  const canonical = inHead.find(one => one.tagName === "link" && attribute(one, "rel")?.toLowerCase() === "canonical"), title = inHead.find(one => one.tagName === "title");
  const href = canonical && attribute(canonical, "href");
  const about: About = {
    whole: true, title: title && text(textOf(title)), description: text(meta("description")), image: text(meta("og:image")), imageAlt: text(meta("og:image:alt")), canonical: href && URL.parse(href)?.protocol === "https:" ? href : undefined,
  };
  return { html, document, root, head, inHead, about, noindex: /noindex/i.test(meta("robots") ?? ""), lang: root && text(attribute(root, "lang")) };
}
/** Puts the tags into the page and takes out the ones that they replace. Everything else stays as it was written. `icon` names the one that somebody set for the site. */
export function withHead({ html, root, head, inHead, lang: written }: Reading, tags: string | null, lang: string, icon?: string): string {
  const cuts: { from: number; to: number; text: string }[] = [], start = root?.sourceCodeLocation?.startTag;
  if (start && !written && lang) cuts.push({ from: start.startOffset + 5, to: start.startOffset + 5, text: ` lang="${escapeHtml(lang)}"` });
  const place = head?.sourceCodeLocation, last = inHead.filter(one => one.sourceCodeLocation).at(-1)?.sourceCodeLocation;
  const at = place?.endTag?.startOffset ?? last?.endOffset ?? place?.startTag?.endOffset ?? start?.endOffset ?? /^\s*<!doctype[^>]*>/i.exec(html)?.[0].length ?? 0;
  if (icon) {
    for (const one of inHead) {
      const place = one.sourceCodeLocation;
      if (place && one.tagName === "link" && attribute(one, "rel")?.toLowerCase().split(/\s+/).includes("icon")) cuts.push({ from: place.startOffset, to: place.endOffset, text: "" });
    }
    cuts.push({ from: at, to: at, text: tag("link", { rel: "icon", type: "image/png", href: `/favicon.ico?v=${icon}` }) + "\n" });
  }
  if (tags !== null) {
    const keepsData = inHead.some(one => one.tagName === "script" && /ld\+json/i.test(attribute(one, "type") ?? "")), robots = /<meta name="robots"/.test(tags);
    for (const one of inHead) {
      const place = one.sourceCodeLocation, name = (attribute(one, "name") ?? attribute(one, "property") ?? "").toLowerCase(), rel = attribute(one, "rel")?.toLowerCase();
      const replaced = one.tagName === "title" || (one.tagName === "meta" && (MANAGED.test(name) || (name === "robots" && robots))) || (one.tagName === "link" && (rel === "canonical" || (rel === "alternate" && attribute(one, "hreflang") !== undefined)));
      if (place && replaced) cuts.push({ from: place.startOffset, to: place.endOffset, text: "" });
    }
    // A page that describes itself to search engines keeps its own description.
    cuts.push({ from: at, to: at, text: `${keepsData ? tags.replace(/\n<script type="application\/ld\+json">.*?<\/script>/g, "") : tags}\n` });
  }
  let result = "", done = 0;
  for (const cut of cuts.sort((a, b) => a.from - b.from || a.to - b.to)) {
    result += html.slice(done, cut.from) + cut.text;
    done = Math.max(done, cut.to);
  }
  return result + html.slice(done);
}
export const stylesOf = ({ document }: Reading) => styleHashes(document);
export const asHtml = (head: Head) => new Safe(head.html);
