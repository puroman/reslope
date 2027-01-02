// Everything that may appear in a page as HTML without being escaped is made in this file: cleaned Markdown, pictures, JSON and the tags for search engines.
import { Marked } from "marked";
import sanitize from "sanitize-html";
import type { PublicMedia } from "@reslope/contracts/hosted-sites";
import { isMedia, safeLink } from "./fields";

/** Text that is HTML already. In an attribute it is escaped like any other. */
export class Safe {
  constructor(readonly html: string) {}
  toString() { return this.html; }
}
export type MediaMap = ReadonlyMap<string, PublicMedia>;
const signs: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "`": "&#96;" };
export const escapeHtml = (text: string) => text.replace(/[&<>"'`]/g, sign => signs[sign]);
/** JSON that can stand in a script, where a < could end it. */
export const scriptJson = (value: unknown) => new Safe((JSON.stringify(value) ?? "null").replace(/[<>&\u2028\u2029]/g, sign => "\\u" + sign.charCodeAt(0).toString(16).padStart(4, "0")));

/** The tags with their attributes. A value of null leaves the attribute out. */
export const tag = (name: string, attributes: Record<string, string | number | null | undefined>) =>
  `<${name}${Object.entries(attributes).map(([key, value]) => value === null || value === undefined ? "" : ` ${key}="${escapeHtml(String(value))}"`).join("")}>`;

export interface Picture { url: string; alt: string; width: number | null; height: number | null; srcset: string | null }
/** A picture of a record: an object of the media store or a file of the version. */
export function pictureOf(value: unknown, media: MediaMap): Picture | null {
  if (typeof value !== "string" || !value) return null;
  if (!isMedia(value)) return safeLink(value) ? { url: value, alt: "", width: null, height: null, srcset: null } : null;
  const found = media.get(value);
  if (!found) return null;
  const sizes = [...found.variants.map(one => `${one.url} ${one.width}w`), ...(found.width ? [`${found.url} ${found.width}w`] : [])];
  return { url: found.url, alt: found.alt, width: found.width, height: found.height, srcset: found.variants.length ? sizes.join(", ") : null };
}
export function picture(value: unknown, media: MediaMap, { alt, sizes = "100vw", eager = false }: { alt?: string; sizes?: string; eager?: boolean } = {}): Safe {
  const found = pictureOf(value, media);
  return new Safe(found ? tag("img", { src: found.url, srcset: found.srcset, sizes: found.srcset && sizes, alt: alt ?? found.alt, width: found.width, height: found.height, loading: eager ? null : "lazy", fetchpriority: eager ? "high" : null, decoding: "async" }) : "");
}

const marked = new Marked({ gfm: true, async: false });
const tags = ["h1", "h2", "h3", "h4", "h5", "h6", "p", "br", "hr", "blockquote", "pre", "code", "kbd", "samp", "var", "ul", "ol", "li", "dl", "dt", "dd", "a", "strong", "b", "em", "i", "u", "s", "del", "ins", "mark", "small", "sub", "sup", "abbr", "cite", "q", "time",
  "img", "figure", "figcaption", "table", "caption", "thead", "tbody", "tfoot", "tr", "th", "td", "details", "summary", "input", "span", "div"];
/** Markdown as HTML that cannot run code, load a frame or style the page. */
export function markdown(source: string, media: MediaMap): Safe {
  return new Safe(sanitize(marked.parse(source) as string, {
    allowedTags: tags,
    // The parser opens unclosed tags again in every paragraph, so a few hundred of them would become millions.
    nestingLimit: 32,
    allowedAttributes: {
      a: ["href", "title"], img: ["src", "srcset", "sizes", "alt", "title", "width", "height", "loading", "decoding"], code: ["class"], ol: ["start"], li: ["value"], th: ["align", "colspan", "rowspan", "scope"], td: ["align", "colspan", "rowspan"],
      time: ["datetime"], abbr: ["title"], details: ["open"], input: [{ name: "type", values: ["checkbox"] }, "checked", "disabled"],
    },
    allowedClasses: { code: [/^language-[\w+#-]{1,40}$/] },
    allowedSchemes: ["https", "http", "mailto", "tel"], allowProtocolRelative: false, disallowedTagsMode: "discard",
    transformTags: {
      input: (tagName, { type, checked }) => ({ tagName, attribs: { type: type === "checkbox" ? "checkbox" : "hidden", disabled: "", ...(checked !== undefined && { checked: "" }) } }),
      img: (tagName, attribs) => {
        const found = pictureOf(attribs.src, media), kept = Object.fromEntries(["alt", "title", "width", "height"].filter(name => attribs[name]).map(name => [name, attribs[name]]));
        if (!found) return { tagName, attribs: {} };
        const size: Record<string, string> = found.width && found.height ? { width: String(found.width), height: String(found.height) } : {};
        const attributes: Record<string, string> = { src: found.url, ...(found.srcset && { srcset: found.srcset, sizes: "(min-width: 48rem) 48rem, 100vw" }), alt: found.alt, loading: "lazy", decoding: "async", ...size, ...kept };
        return { tagName, attribs: attributes };
      },
    },
    exclusiveFilter: ({ tag: name, attribs }) => (name === "img" && !attribs.src) || (name === "input" && attribs.type !== "checkbox"),
  }));
}
