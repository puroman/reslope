import { parse, serialize, type DefaultTreeAdapterTypes } from "parse5";
import { safeRelativePath } from "@/lib/storage/rules/paths";

const PACKAGE = "https://package.invalid", NOWHERE = "about:blank";
const LINKS = new Set(["src", "href", "poster", "action", "formaction", "data"]);

/** Resolves a package's own link below `root`. A link that would leave the package opens nothing. */
export function packageReference(value: string, base: string, root: string): string {
  const link = value.trim();
  if (!link || link.startsWith("#") || link.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(link)) return value;
  const url = URL.parse(link.startsWith("/") ? root + link.slice(1) : link, PACKAGE + base);
  if (!url?.pathname.startsWith(root)) return NOWHERE;
  try {
    const file = decodeURIComponent(url.pathname.slice(root.length)).replace(/\/$/, "");
    if (file) safeRelativePath(file, "package");
    return url.pathname + url.search + url.hash;
  } catch {
    return NOWHERE;
  }
}

export function packageCss(css: string, base: string, root: string): string {
  return css.replace(/(url\(\s*|@import\s+)(?:"([^"]*)"|'([^']*)')|(url\(\s*)([^)'"\s]+)/gi,
    (_, before?: string, double?: string, single?: string, bareBefore?: string, bare?: string) => {
      const quote = bare !== undefined ? "" : double !== undefined ? '"' : "'";
      return (before ?? bareBefore) + quote + packageReference(double ?? single ?? bare!, base, root) + quote;
    });
}

/** A candidate ends at a comma outside brackets. An address may contain commas but not end in one. */
function packageSrcset(value: string, base: string, root: string): string {
  const address = /[\s,]*([^\s,]\S*)/y, size = /(?:\([^)]*\)?|[^,(])*/y, candidates: string[] = [];
  for (let found = address.exec(value); found; found = address.exec(value)) {
    const url = found[1].replace(/,+$/, "");
    size.lastIndex = address.lastIndex;
    const descriptor = url === found[1] ? size.exec(value)![0] : "";
    address.lastIndex += descriptor.length;
    candidates.push(packageReference(url, base, root) + descriptor.trimEnd());
  }
  return candidates.join(", ");
}

/** The address a package file's own relative links start from. */
export function packageBase(file: string, root: string): string {
  return root + file.split("/").slice(0, -1).map(folder => `${encodeURIComponent(folder)}/`).join("");
}

export function packageHtml(html: string, file: string, root: string): { html: string; base: string } {
  const document = parse(html), elements: DefaultTreeAdapterTypes.Element[] = [];
  const pending: DefaultTreeAdapterTypes.Node[] = [document];
  for (let node = pending.pop(); node; node = pending.pop()) {
    if ("tagName" in node) elements.push(node);
    if ("childNodes" in node) pending.push(...[...node.childNodes].reverse());
  }
  const authored = elements.find(element => element.tagName === "base")?.attrs.find(attr => attr.name === "href");
  let base = packageBase(file, root);
  if (authored?.value) {
    const resolved = packageReference(authored.value, base, root);
    if (resolved.startsWith(root)) base = resolved;
  }
  for (const element of elements) {
    for (const attr of element.attrs) {
      if (attr === authored) attr.value = base;
      else if (LINKS.has(attr.name)) attr.value = packageReference(attr.value, base, root);
      else if (attr.name === "srcset" || attr.name === "imagesrcset") attr.value = packageSrcset(attr.value, base, root);
      else if (attr.name === "style") attr.value = packageCss(attr.value, base, root);
    }
    if (element.tagName === "style") for (const text of element.childNodes) if ("value" in text) text.value = packageCss(text.value, base, root);
  }
  return { html: serialize(document), base };
}
