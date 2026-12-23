import { defaultTreeAdapter, html as spec, parse, type DefaultTreeAdapterTypes as Tree } from "parse5";
import { TEXT_MARK } from "./protocol";

/**
 * Maps text on the page to the exact characters of the source that produced it. The page is parsed
 * by the same rules a browser follows, so the mapping never depends on how tidy the markup is.
 */
export interface TextRange {
  start: number;
  end: number;
  /** What the page shows for this range. */
  value: string;
  /** False when the range also covers markup the parser dropped, which a rewrite would delete. */
  writable: boolean;
  /** The end of `value` that comes from space after `</body>`, outside the range. */
  tail: string;
}

export interface ElementSlot {
  el: number;
  /** Where the element's attributes begin. */
  attrAt: number;
  texts: TextRange[];
}

/** One changed text: the `i`th text directly inside element `el`, as first shown and as it reads now. */
export interface TextPatch {
  el: number;
  i: number;
  before: string;
  text: string;
  /** What the last save wrote, when there was one. */
  saved?: string;
}

export interface WritebackResult {
  html: string;
  applied: TextPatch[];
  skipped: TextPatch[];
}

export const MAX_PATCH_TEXT_LENGTH = 100_000;

/** Elements whose text is not page copy: never marked, and never counted as text someone cannot edit. */
export const UNEDITABLE_TAGS = [
  "head", "title", "script", "style", "textarea", "select", "template", "noscript", "iframe", "object", "canvas",
  "svg", "math", "xmp", "noembed", "noframes", "plaintext",
];

/** Never numbered. Tabs opened before this parser number elements the same way, so their saves still land. */
const UNNUMBERED_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr",
  "script", "style", "textarea", "title",
]);

// The editor loads the page through srcdoc, which browsers never lay out in quirks mode.
const treeAdapter = { ...defaultTreeAdapter, getDocumentMode: () => spec.DOCUMENT_MODE.NO_QUIRKS };

export function scanEditableText(source: string): Map<number, ElementSlot> {
  const offset = source.startsWith("\uFEFF") ? 1 : 0; // decoding the response drops it before the browser parses
  const found = new Map<number, Omit<ElementSlot, "el"> & { shown: boolean }>();
  const queue: { node: Tree.ParentNode; hidden: boolean }[] =
    [{ node: parse(source.slice(offset), { sourceCodeLocationInfo: true, treeAdapter }), hidden: false }];

  for (let next = queue.pop(); next; next = queue.pop()) {
    const { node } = next;
    const element = "tagName" in node ? node : null;
    const hidden = next.hidden || !!element && UNEDITABLE_TAGS.includes(element.tagName);
    const children = element?.tagName === "template" ? (element as Partial<Tree.Template>).content?.childNodes ?? node.childNodes : node.childNodes;
    const tag = element?.sourceCodeLocation?.startTag;
    const selfClosed = !!tag && element.namespaceURI !== spec.NS.HTML && source[offset + tag.endOffset - 2] === "/";
    // Misnested markup makes the parser repeat an element. The first one is the one the script will meet first.
    if (tag && !found.has(tag.startOffset) && !selfClosed && !UNNUMBERED_TAGS.has(element.tagName)) {
      const texts = children.flatMap(child => child.nodeName === "#text" ? rangeOf(source, child as Tree.TextNode, offset) : []);
      const dropped = /^\r?\n/.exec(source.slice(offset + tag.endOffset, offset + tag.endOffset + 2))?.[0].length;
      if (dropped && ["pre", "listing"].includes(element.tagName) && texts[0]?.start === offset + tag.endOffset) texts[0].start += dropped;
      found.set(tag.startOffset, {
        attrAt: offset + tag.startOffset + 1 + element.tagName.length, texts,
        shown: !hidden && texts.some(text => /\S/.test(text.value)),
      });
    }
    for (let i = children.length - 1; i >= 0; i--) {
      if ("childNodes" in children[i]) queue.push({ node: children[i] as Tree.Element, hidden });
    }
  }

  const ordered = [...found].sort(([a], [b]) => a - b);
  return new Map(ordered.flatMap(([, { shown, ...slot }], el) => shown ? [[el, { el, ...slot }] as const] : []));
}

function rangeOf(source: string, { value, sourceCodeLocation }: Tree.TextNode, offset: number): TextRange {
  const { startOffset, endOffset } = sourceCodeLocation!;
  let start = offset + startOffset, end = offset + endOffset;
  // After dropping a space or a line break, the parser reports an entity as starting at its last character.
  start -= /&[#\w]*$/.exec(source.slice(Math.max(0, start - 40), start))?.[0].length ?? 0;
  const closing = /<\/(?:body|html)\s*>(?:\s|<\/html\s*>)*$/i.exec(source.slice(start, end))?.[0] ?? "";
  end -= closing.length;
  const tail = closing.replace(/<[^>]*>/g, "").replace(/\r\n?/g, "\n");
  return { start, end, value, tail, writable: !/<[a-z!?/]/i.test(source.slice(start, end)) };
}

/** Marks each element that has text of its own. */
export function markEditableText(source: string, key = ""): string {
  let marked = "", cursor = 0;
  for (const { el, attrAt, texts } of scanEditableText(source).values()) {
    const flags = texts.map(text => text.writable ? "1" : "0").join("");
    marked += `${source.slice(cursor, attrAt)} ${TEXT_MARK}="${key}:${el}:${flags}"`;
    cursor = attrAt;
  }
  return marked + source.slice(cursor);
}

export function escapeText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const collapse = (text: string) => text.replace(/\s+/g, " ").trim();

function isPatch(raw: unknown): raw is TextPatch {
  const { el, i, before, text } = (raw ?? {}) as Partial<TextPatch>;
  return Number.isInteger(el) && Number.isInteger(i) && typeof before === "string" && typeof text === "string";
}

/** Rewrites only the changed texts. Anything that no longer matches the source is returned in `skipped`. */
export function applyTextPatches(source: string, patches: readonly unknown[]): WritebackResult {
  const slots = scanEditableText(source);
  const applied: TextPatch[] = [], skipped: TextPatch[] = [];
  const targets = new Map<TextRange, string>();
  for (const patch of patches.filter(isPatch)) {
    const range = slots.get(patch.el)?.texts[patch.i];
    const matches = range?.writable && !targets.has(range)
      && Math.max(patch.before.length, patch.text.length) <= MAX_PATCH_TEXT_LENGTH
      && collapse(range.value) === collapse(patch.before);
    if (matches) {
      const text = range.tail && patch.text.endsWith(range.tail) ? patch.text.slice(0, -range.tail.length) : patch.text;
      targets.set(range, patch.text === patch.before ? source.slice(range.start, range.end) : escapeText(text));
    }
    (matches ? applied : skipped).push(patch);
  }
  let html = "", cursor = 0;
  for (const [range, text] of [...targets].sort(([a], [b]) => a.start - b.start)) {
    html += source.slice(cursor, range.start) + text;
    cursor = range.end;
  }
  return { html: html + source.slice(cursor), applied, skipped };
}
