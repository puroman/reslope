// Reads a page once and finds the styles written into it. Their hashes let them work under a policy that forbids inline code.
import { defaultTreeAdapter as tree, parse, serialize, type DefaultTreeAdapterTypes as Dom } from "parse5";

export type Element = Dom.Element;
/** In the order of the page. A list and no recursion, because a page can be thousands of elements deep. */
export function* elements(node: Dom.ParentNode): Generator<Element> {
  const open = [...node.childNodes].reverse();
  for (let child = open.pop(); child; child = open.pop()) {
    if (!tree.isElementNode(child)) continue;
    yield child;
    const inner = (child.tagName === "template" ? (child as Dom.Template).content : child).childNodes;
    for (let index = inner.length - 1; index >= 0; index--) open.push(inner[index]);
  }
}
export const textOf = (element: Element) => element.childNodes.map(node => tree.isTextNode(node) ? node.value : "").join("");
const MOST_ELEMENTS = 200_000;
/** A short text can become a page of millions of elements, so they are counted while it is read. */
export function read(html: string, places = false): Dom.Document {
  let count = 0;
  return parse(html, { sourceCodeLocationInfo: places, treeAdapter: { ...tree, createElement(...element) {
    if (++count > MOST_ELEMENTS) throw new Error(`The page has more than ${MOST_ELEMENTS.toLocaleString("en")} elements.`);
    return tree.createElement(...element);
  } } });
}

/** Styles with their addresses below a base. */
export const relocateStyles = (css: string, base: string) => css.replace(/(url\(\s*["']?|@import\s+["'])\/(?!\/)/gi, `$1${base}/`);
const ADDRESSES = new Set(["href", "src", "action", "formaction", "poster", "data", "background"]), LISTS = new Set(["srcset", "imagesrcset"]);
/** The page as it stands below a base. Addresses that a script makes are not seen here. */
export function relocate(html: string, base: string): string {
  const page = read(html), below = (address: string) => address.trimStart().replace(/^\/(?!\/)/, base + "/");
  for (const element of elements(page)) {
    for (const attribute of element.attrs) {
      if (ADDRESSES.has(attribute.name)) attribute.value = below(attribute.value);
      else if (LISTS.has(attribute.name)) attribute.value = attribute.value.split(/,\s+/).map(below).join(", ");
      else if (attribute.name === "style") attribute.value = relocateStyles(attribute.value, base);
    }
    if (element.tagName === "style") for (const node of element.childNodes) if (tree.isTextNode(node)) node.value = relocateStyles(node.value, base);
  }
  return serialize(page);
}

const MOST = 50;
/** The sources for the policy. A page with more blocks than this keeps its styles in a file. */
export async function styleHashes(document: Dom.Document): Promise<string[]> {
  const found = new Set<string>();
  for (const element of elements(document)) if (element.tagName === "style") found.add(textOf(element));
  return Promise.all([...found].slice(0, MOST).map(async css => `'sha256-${btoa(String.fromCharCode(...await digest(css)))}'`));
}
export const digest = async (data: string | Uint8Array) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", (typeof data === "string" ? new TextEncoder().encode(data) : data) as BufferSource));
