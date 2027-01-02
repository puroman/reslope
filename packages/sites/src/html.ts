// Reads a page once and finds the styles written into it. Their hashes let them work under a policy that forbids inline code.
import { defaultTreeAdapter as tree, parse, serialize, type DefaultTreeAdapterTypes as Dom } from "parse5";

export type Element = Dom.Element;
export function* elements(node: Dom.ParentNode): Generator<Element> {
  for (const child of node.childNodes) {
    if (!tree.isElementNode(child)) continue;
    yield child;
    yield* elements(child.tagName === "template" ? (child as Dom.Template).content : child);
  }
}
export const textOf = (element: Element) => element.childNodes.map(node => tree.isTextNode(node) ? node.value : "").join("");
export const read = (html: string, places = false): Dom.Document => parse(html, { sourceCodeLocationInfo: places });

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
