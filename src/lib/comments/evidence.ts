import { createHash } from "node:crypto";
import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { readEvidence, type PdfText } from "@/lib/discussions/evidence";
import { cut, fail } from "@/lib/discussions/model";
import { CommentQuoteError } from "@/lib/errors";
import { getStorage, safeRelativePath } from "@/lib/storage";
import type { Site, Version } from "@/lib/types";
import type { CommentAnchor } from "@reslope/contracts/discussions/contracts";
import { PACKAGE_ENTRY } from "@reslope/contracts/package-contract";

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;
const INLINE = /^(a|abbr|b|bdi|bdo|cite|code|data|del|dfn|em|font|i|img|ins|kbd|label|mark|output|picture|q|s|samp|small|span|strong|sub|sup|time|u|var|wbr)$/;
/** Browsers put drawings in the line, except these parts. */
const joins = ({ tagName, namespaceURI }: Element) => namespaceURI === "http://www.w3.org/2000/svg" ? !/^(text|foreignObject)$/.test(tagName) : INLINE.test(tagName);
const UNREAD = /^(head|script|style|noscript|template|input|textarea|select|form)$/;
const attribute = (node: Element, name: string) => node.attrs.find(attr => attr.name === name)?.value;
const elements = (node?: Element) => (node?.childNodes ?? []).filter(child => "tagName" in child);

/** Text in page order. It keeps its own stack because a page can be nested deeper than calls can go. `apart` puts a gap between elements that touch. */
function textOf(root: Node, skip?: (element: Element) => boolean, apart = false) {
  const stack: (Node | string)[] = [root];
  let text = "";
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (typeof node === "string") text += node;
    else if ("value" in node) text += node.value;
    else if ("childNodes" in node) {
      const element = "tagName" in node ? node : null;
      if (element && skip && (UNREAD.test(element.tagName) || skip(element) || attribute(element, "hidden") !== undefined || attribute(element, "aria-hidden") === "true")) continue;
      const gap = element && joins(element) ? "" : " ";
      stack.push(gap);
      for (let index = node.childNodes.length; index--;) {
        stack.push(node.childNodes[index]);
        if (apart && index && [index, index - 1].every(at => "tagName" in node.childNodes[at])) stack.push(" ");
      }
      stack.push(gap);
    }
  }
  return text;
}

const unquoted = (element: Element) => element.tagName === "button" || attribute(element, "contenteditable") !== undefined;

function html(source: string) {
  const page = parse(source), root = page.childNodes.find(node => node.nodeName === "html") as Element;
  const head = elements(elements(root).find(node => node.tagName === "head"));
  const title = head.find(node => node.tagName === "title"), description = head.find(node => attribute(node, "name")?.toLowerCase() === "description");
  return {
    summary: [title ? textOf(title) : "", description ? attribute(description, "content") : "", textOf(page, ({ tagName }) => tagName === "svg")].join(" "),
    readings: [textOf(page, () => false), textOf(page, unquoted)],
    // A stylesheet often shows neighbours such as two spans on lines or in columns of their own. The website then reads a gap there.
    apart: textOf(page, unquoted, true),
  };
}

/** The website marks the first place that has these words, so a quote that nobody selected there has to have only one. */
function assertOnce(readings: string[], quote: string) {
  const tidy = (value: string) => value.replace(/\s+/g, " ").trim(), exact = tidy(quote);
  const [{ text, found }] = readings.map(reading => {
    const text = tidy(reading), found: number[] = [];
    for (let at = exact ? text.indexOf(exact) : -1; at >= 0; at = text.indexOf(exact, at + 1)) found.push(at);
    return { text, found };
  }).sort((a, b) => b.found.length - a.found.length);
  if (found.length !== 1) throw new CommentQuoteError(found.length, found.slice(0, 5).map(at => cut(text.slice(Math.max(0, at - 40), at + exact.length + 40)).trim()));
}

async function pdfPage(bytes: Uint8Array, number: number): Promise<PdfText[] | null> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(bytes), disableFontFace: true, verbosity: 0 });
  try {
    const document = await task.promise;
    if (number > document.numPages) return null;
    const page = await document.getPage(number), view = page.getViewport({ scale: 1 });
    return (await page.getTextContent()).items.flatMap(item => {
      if (!("str" in item)) return [];
      const [a, b, c, d, x, y] = item.transform, along = item.width / (Math.hypot(a, b) || 1), up = item.height / (Math.hypot(c, d) || 1);
      const corners = [[0, 0], [along, 0], [0, up], [along, up]].map(([s, t]) => view.convertToViewportPoint(x + a * s + c * t, y + b * s + d * t));
      const across = corners.map(corner => corner[0] / view.width), down = corners.map(corner => corner[1] / view.height);
      return [{ text: item.str, left: Math.min(...across), right: Math.max(...across), top: Math.min(...down), bottom: Math.max(...down) }];
    });
  } finally { await task.destroy(); }
}

/** Call after the reader's access to the version has been checked. With `uniqueQuote`, throws unless the page has the quote exactly once. */
export async function prepareCommentEvidence(site: Site, version: Version, anchor: CommentAnchor, uniqueQuote = false) {
  if (version.siteId !== site.id) fail(400, "Version does not belong to site");
  const kind = version.packageMeta ? "package" : "website", storage = getStorage(kind), files = version.packageMeta?.files;
  // The preview hides the same files.
  const served = (path: string) => files ? path === PACKAGE_ENTRY || files.some(file => file.path === path) : !/(^|\/)\./.test(path);
  return readEvidence({
    async find(input) {
      const path = safeRelativePath(input, kind), size = served(path) ? await storage.sizeOf(site.id, version.id, path) : null;
      return size === null ? null : { path, size };
    },
    read: async ({ path, size }, limit = size) =>
      size > limit ? (await storage.readRange(site.id, version.id, path, 0, limit - 1)).bytes : storage.read(site.id, version.id, path),
    html(source) {
      const page = html(source);
      if (uniqueQuote && anchor.kind === "html") assertOnce([page.readings[1], page.apart], anchor.quote?.exact ?? "");
      return page;
    },
    pdfPage, digest: bytes => createHash("sha256").update(bytes).digest("hex"),
  }, anchor, site.kind === "document" ? version : null);
}
