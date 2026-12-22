import { collapse, decodeEntities } from "./characters";

export const paragraphs = (pieces: string[]) => pieces.filter(Boolean).join("\n\n");
export const prose = (value: string) => collapse(decodeEntities(value));

const block = /^<\/?(?:article|aside|blockquote|br|dd|details|div|dt|figcaption|figure|footer|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|summary|table|td|th|tr|ul)\b/i;
const hidden = /<(head|noscript|script|style|svg|template)\b[^]*?<\/\1\s*>/gi;
const comments = /<!--[^]*?(?:-->|$)/g;
// A "<" that starts no tag is text, as in "5 < 10".
function fragment(input: string) {
  return prose(input.replace(/<(?=[a-z/!?])[^>]+>/gi, tag => block.test(tag) ? "\n" : " "));
}

export function htmlToText(source: string) {
  const title = /<title[^>]*>([^]*?)<\/title>/i.exec(source)?.[1];
  const description = /<meta\s+[^>]*name=["']description["'][^>]*content=["']([^"']*)["']/i.exec(source)
    ?? /<meta\s+[^>]*content=["']([^"']*)["'][^>]*name=["']description["']/i.exec(source);
  const heading = [title ?? "", description?.[1] ?? ""].map(prose).filter(Boolean).join("\n");
  const visible = source.replace(/<!--[^]*?-->/g, " ").replace(hidden, " ");
  return paragraphs([heading, fragment(visible)]);
}

function* embedded(source: string) {
  const parts = /<!--[^]*?(?:-->|$)|<(noscript|script|svg|template)\b[^>]*>([^]*?)<\/\1\s*>/gi;
  for (const [, element, contents] of source.matchAll(parts)) {
    if (!element) continue;
    switch (element.toLowerCase()) {
      case "script": yield contents.trim(); break;
      case "svg":
        for (const [, name, label] of contents.matchAll(/<!--[^]*?(?:-->|$)|<(desc|title|text)\b[^>]*>([^]*?)<\/\1\s*>/gi)) {
          if (name) yield fragment(label.replace(comments, " "));
        }
        break;
      default: yield fragment(contents.replace(comments, " "));
    }
  }
}

export const htmlContentText = (source: string) => paragraphs([htmlToText(source), ...embedded(source)]);
