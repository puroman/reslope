import { createHash } from "node:crypto";
import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { readEvidence, type PdfText } from "@/lib/discussions/evidence";
import { fail } from "@/lib/discussions/model";
import { getStorage, safeRelativePath } from "@/lib/storage";
import type { Site, Version } from "@/lib/types";
import type { CommentAnchor } from "@reslope/contracts/discussions/contracts";
import { PACKAGE_ENTRY } from "@reslope/contracts/package-contract";

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;
const INLINE = /^(a|abbr|b|bdi|bdo|cite|code|del|em|font|i|ins|kbd|label|mark|q|s|samp|small|span|strong|sub|sup|time|u|var|wbr)$/;
const UNREAD = /^(head|script|style|noscript|template|input|textarea|select|form)$/;
const attribute = (node: Element, name: string) => node.attrs.find(attr => attr.name === name)?.value;
const elements = (node?: Element) => (node?.childNodes ?? []).filter(child => "tagName" in child);

/** Text in page order. It keeps its own stack because a page can be nested deeper than calls can go. */
function textOf(root: Node, skip?: RegExp) {
  const stack: (Node | string)[] = [root];
  let text = "";
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (typeof node === "string") text += node;
    else if ("value" in node) text += node.value;
    else if ("childNodes" in node) {
      const element = "tagName" in node ? node : null;
      if (element && skip && (UNREAD.test(element.tagName) || skip.test(element.tagName) || attribute(element, "hidden") !== undefined || attribute(element, "aria-hidden") === "true")) continue;
      const gap = element && INLINE.test(element.tagName) ? "" : " ";
      stack.push(gap);
      for (let index = node.childNodes.length; index--;) stack.push(node.childNodes[index]);
      stack.push(gap);
    }
  }
  return text;
}

function html(source: string) {
  const page = parse(source), root = page.childNodes.find(node => node.nodeName === "html") as Element;
  const head = elements(elements(root).find(node => node.tagName === "head"));
  const title = head.find(node => node.tagName === "title"), description = head.find(node => attribute(node, "name")?.toLowerCase() === "description");
  return {
    summary: [title ? textOf(title) : "", description ? attribute(description, "content") : "", textOf(page, /^svg$/)].join(" "),
    readings: [textOf(page, /^$/), textOf(page, /^button$/)],
  };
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

/** Call after the reader's access to the version has been checked. */
export async function prepareCommentEvidence(site: Site, version: Version, anchor: CommentAnchor) {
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
    html, pdfPage, digest: bytes => createHash("sha256").update(bytes).digest("hex"),
  }, anchor, site.kind === "document" ? version : null);
}
