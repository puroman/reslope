import { MAX_PAGE_BYTES } from "./bookmarklet";

export interface IncomingPage { html: string; title: string; url: string }

/** SECURITY: the preview runs untrusted scripts. Only the opener may say what the person is about to publish. */
export const isFromOpener = (source: MessageEventSource | null, opener: Window | null) => opener !== null && source === opener;

/**
 * Checks shape and size only. A file:// page has the origin "null", so its sender cannot be verified. What
 * protects people is that nothing is published before they confirm it; keep it so.
 */
export function parseIncomingPage(data: unknown): IncomingPage | null {
  const { html, title, url } = Object((data as { __reslopePage?: unknown } | null)?.__reslopePage) as Record<string, unknown>;
  if (typeof html !== "string" || !html.trim() || new Blob([html]).size > MAX_PAGE_BYTES) return null;
  const text = (value: unknown, length: number) => typeof value === "string" ? value.slice(0, length).trim() : "";
  return { html, title: text(title, 200), url: text(url, 2000) };
}

/**
 * Files next to the page that will be missing once it is published alone. This only feeds a warning, so
 * regular expressions are good enough.
 */
export function missingLocalAssets(html: string): string[] {
  const tags = (names: string) => html.match(new RegExp(`<(?:${names})\\b[^>]*>`, "gi")) ?? [];
  const attribute = (tag: string, name: string) => new RegExp(`(?<![\\w-])${name}\\s*=\\s*(["'])(.*?)\\1`, "is").exec(tag)?.[2] ?? "";
  const styles = [...html.match(/<style\b[^>]*>.*?<\/style>/gis) ?? [], ...tags("[a-z][\\w-]*").map(tag => attribute(tag, "style"))];
  const found = [
    ...tags("img|script|source|video|audio|iframe").map(tag => attribute(tag, "src")),
    ...tags("link").filter(tag => /\b(stylesheet|preload|icon)\b/i.test(attribute(tag, "rel"))).map(tag => attribute(tag, "href")),
    // A data: address contains a comma, which otherwise separates the candidates.
    ...tags("img|source").flatMap(tag => Array.from(attribute(tag, "srcset").matchAll(/(?:^|,)\s*(data:\S+|[^\s,]+)/gi), match => match[1])),
    ...styles.flatMap(css => Array.from(css.matchAll(/url\(\s*(["']?)(.+?)\1\s*\)/gi), match => match[2])),
  ];
  return [...new Set(found.map(path => path.trim()))].filter(path => path && !/^(#|data:|(https?:)?\/\/)/i.test(path));
}
