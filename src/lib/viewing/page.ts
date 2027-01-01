import tokens from "@/lib/server-tokens.generated.json" with { type: "json" };
import { defaultTreeAdapter, parse, type DefaultTreeAdapterTypes } from "parse5";
import { dataRuntimeBootstrap } from "@/lib/artifact-data-runtime";
import { commentPreviewBootstrap, commentPreviewInvocation } from "@/lib/comment-bridge";
import { ANDROID_KEEPS_PLACE, previewCanvasBootstrap, previewFrameBootstrap, TOUCH_KEEPS_PLACE } from "@/lib/preview-canvas";
import { previewInteractionBootstrap } from "@/lib/preview-interaction";
import { previewLocationBootstrap } from "@/lib/preview-location";
import { mediaTag } from "@reslope/contracts/package-contract";
import { navigationScript } from "./navigation";

/** Never add allow-same-origin: the missing origin is what keeps an artifact away from the reader's session. */
export const PREVIEW_SANDBOX_CSP = "sandbox allow-downloads allow-forms allow-modals allow-popups allow-scripts";

export function viewingPolicy(connectSrc: readonly string[] = [], packaged = false): string {
  const sandbox = packaged ? PREVIEW_SANDBOX_CSP.replace(" allow-downloads", "") : PREVIEW_SANDBOX_CSP;
  const sources = connectSrc.map(source => source.trim()).filter(Boolean);
  return sources.length ? `${sandbox}; connect-src ${sources.join(" ")}` : sandbox;
}

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ENTITIES[char]);

// HTML's own whitespace. `\s` would add characters, such as a non-breaking space, that open the body.
const SPACE = String.raw`\t\n\f\r `;
const ATTRIBUTES = String.raw`(?:[${SPACE}]+[^${SPACE}"'<>/=]+(?:[${SPACE}]*=[${SPACE}]*(?:"[^"]*"|'[^']*'|[^${SPACE}"'=<>${"`"}]+))?)*[${SPACE}]*>`;
const BEFORE_CONTENT = new RegExp(String.raw`[${SPACE}]+|<!--(?:-?>|[^]*?(?:--!?>|$))|<[!?][^>]*>|<html${ATTRIBUTES}`, "iy");
const HEAD_TAG = new RegExp(`<head${ATTRIBUTES}`, "iy");

/**
 * The earliest point where injected markup is part of the page and still runs before everything the
 * page brings. A `<head>` counts only where a browser would honour it, so one inside a template,
 * a comment or a script cannot move the injection to a place where it stays inert.
 */
function contentStart(html: string): { at: number; inHead: boolean } {
  // A browser drops one byte order mark, but only as the very first character.
  let at = html.startsWith("\uFEFF") ? 1 : 0;
  for (BEFORE_CONTENT.lastIndex = at; BEFORE_CONTENT.test(html); at = BEFORE_CONTENT.lastIndex);
  HEAD_TAG.lastIndex = at;
  const inHead = HEAD_TAG.test(html);
  return { at: inHead ? HEAD_TAG.lastIndex : at, inHead };
}

/** Adds markup ahead of everything the page brings, but after its doctype and `<html>`: before them, a browser would ignore the one and add to the other. */
export function insertInHead(html: string, markup: string): string {
  const { at } = contentStart(html);
  return html.slice(0, at) + markup + html.slice(at);
}

const script = (code: string) => `<script data-artifact-bootstrap>${code}</script>`;

/** Runs inside the page. A page without an origin may not use browser storage, so it gets one that ends with the page. */
function provideStorage() {
  for (const name of ["localStorage", "sessionStorage"] as const) {
    try {
      window[name].getItem("");
    } catch {
      const items = new Map<string, string>();
      Object.defineProperty(window, name, { value: {
        get length() { return items.size; },
        key: (index: number) => [...items.keys()][index] ?? null,
        getItem: (key: string) => items.get(String(key)) ?? null,
        setItem: (key: string, value: string) => { items.set(String(key), String(value)); },
        removeItem: (key: string) => { items.delete(String(key)); },
        clear: () => items.clear(),
      } });
    }
  }
}

/** Runs inside a page that has no shared data: every capability it asks for is absent. */
function offerNothing() {
  const use = async () => null, scope = window as unknown as Record<"reslope" | "claude", { use?: typeof use } | undefined>;
  (scope.reslope ??= {}).use = use;
  (scope.claude ??= {}).use = use;
}

/** Runs inside a package page, so the reader knows when to offer the way back to the file list. */
function announceLocation(directory: boolean, reader: string) {
  const announce = () => parent.postMessage({ type: "artifact:package-location", directory }, reader);
  window.addEventListener("message", event => {
    if (event.source === parent && (reader === "*" || event.origin === reader) && event.data?.type === "artifact:package-location-request") announce();
  });
  window.addEventListener("pageshow", announce);
  document.addEventListener("DOMContentLoaded", announce, { once: true });
  announce();
}

export function packageLocationScript(directory: boolean, reader: string): string {
  return script(`(${announceLocation})(${directory},${JSON.stringify(reader).replaceAll("<", "\\u003c")});`);
}

function runtimeScript(readerBinding?: string, reader = "*", database = true, composer?: string): string {
  return readerBinding && reader !== "*" ? dataRuntimeBootstrap(reader, readerBinding, database, composer) : script(`(${offerNothing})();`);
}

const pageStart = (base: string, mount: string, files: string | null) =>
  `<base href="${escapeHtml(base)}">${script(`(${provideStorage})();`)}${navigationScript(mount, files)}`;

export interface PageFrame {
  /** Where the artifact's files start, access key included. */
  root: string;
  /** Where the platform is mounted, or an empty string. */
  mount: string;
  /** The reader's origin, the only one the page talks to. "*" when the deployment has no fixed address. */
  reader: string;
  path: string;
  /** Where this page's relative links start, when that is not `root`. */
  base?: string;
  document?: boolean;
  packaged?: boolean;
  readerBinding?: string;
  database?: boolean;
  comments?: boolean;
  /** Opened at the address an app asked for. Only then a page around it can ask for room and renew its address, and light or dark come from the system. */
  forApp?: boolean;
}

export function framePage(html: string, { root, mount, reader, path, base = root, document = false, packaged = false, readerBinding, database, comments, forApp }: PageFrame): string {
  const comment = [path, reader, document, root, packaged] as const;
  const composer = comments && readerBinding && reader !== "*" ? commentPreviewInvocation(...comment) : undefined;
  return insertInHead(html,
    pageStart(base, mount, packaged ? root : null) + previewInteractionBootstrap() + (composer ? "" : commentPreviewBootstrap(...comment)) + previewCanvasBootstrap(reader, forApp) + (forApp ? previewFrameBootstrap(reader, root) + script(ANDROID_KEEPS_PLACE) : document ? script(TOUCH_KEEPS_PLACE) : "") +
    previewLocationBootstrap() + runtimeScript(readerBinding, reader, database, composer));
}

/** The parts that the server and its scripts add to a page. The server's `<base>` stands right before its first script. */
const ADDED = "data-artifact-bootstrap", READER_THEME = "data-artifact-theme", ADDED_TO_ROOT = [READER_THEME, "data-artifact-comment-select"];

/** The source of a page that publishes itself, usually its own `outerHTML`, without everything that was added to it for one reader. */
export function authoredSource(html: string): string {
  if (!html.includes("data-artifact-")) return html;
  const cuts: { startOffset: number; endOffset: number }[] = [];
  const pending: DefaultTreeAdapterTypes.ParentNode[] = [parse(html, { sourceCodeLocationInfo: true })];
  const added = (node?: DefaultTreeAdapterTypes.ChildNode) => !!node && defaultTreeAdapter.isElementNode(node) && node.attrs.some(attr => attr.name === ADDED);
  while (pending.length) {
    const { childNodes } = pending.pop()!;
    for (const [index, node] of childNodes.entries()) {
      if (!defaultTreeAdapter.isElementNode(node)) continue;
      const place = node.sourceCodeLocation, attrs = place?.attrs ?? {};
      if (added(node) || (node.tagName === "base" && added(childNodes[index + 1]))) {
        if (place) cuts.push(place);
        continue;
      }
      pending.push(node);
      if (node.tagName !== "html") continue;
      for (const name of attrs[READER_THEME] ? ["data-theme", ...ADDED_TO_ROOT] : ADDED_TO_ROOT) {
        if (attrs[name]) cuts.push({ startOffset: attrs[name].startOffset - 1, endOffset: attrs[name].endOffset });
      }
    }
  }
  return cuts.sort((a, b) => b.startOffset - a.startOffset).reduce((text, cut) => text.slice(0, cut.startOffset) + text.slice(cut.endOffset), html);
}

/** Completes an entry page written without a doctype or root element. Returns null for a page that has either. */
export function completeFragment(source: string): { html: string; defaults: string } | null {
  const html = source.replace(/^\uFEFF/, "");
  if (/^\s*<!doctype\s+html\s*>/i.test(html)) return null; // the usual case, decided without parsing
  const document = parse(html, { sourceCodeLocationInfo: true }), root = document.childNodes.find(defaultTreeAdapter.isElementNode);
  if (root?.sourceCodeLocation?.startTag || document.childNodes.some(defaultTreeAdapter.isDocumentTypeNode)) return null;
  const head = root?.childNodes.find(defaultTreeAdapter.isElementNode);
  const sized = head?.childNodes.some(node => defaultTreeAdapter.isElementNode(node) && node.tagName === "meta" &&
    node.attrs.some(attr => attr.name === "name" && attr.value.toLowerCase() === "viewport"));
  return {
    html: `<!doctype html><html>${head?.sourceCodeLocation?.startTag ? "" : "<head>"}${html}`,
    defaults: `<meta charset="utf-8">${sized ? "" : '<meta name="viewport" content="width=device-width, initial-scale=1">'}<style>:where(body){margin:0}</style>`,
  };
}

/** Style for the dark theme, which follows the reader and otherwise the system. */
const inDark = (style: string) => `html[data-theme="dark"]{color-scheme:dark;${style}}@media(prefers-color-scheme:dark){html:not([data-theme]){color-scheme:dark;${style}}}`;
/** A page that the server makes around one file. Its `artifact-document` makes a comment belong to the whole file, unless it is on a picture. */
const filePage = (style: string, body: string) => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="artifact-document"><style>${style}</style></head><body>${body}</body></html>`;

/** Shows a file as it is written. */
export const textPage = (text: string) => filePage(`${inDark(`--behind:${tokens.codeBackground};--ink:${tokens.lightText}`)}body{margin:0;padding:24px;background:var(--behind,${tokens.paper});color:var(--ink,${tokens.text})}pre{margin:0;font:${tokens.viewer.body}/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;tab-size:4}`,
  `<pre>\n${escapeHtml(text)}</pre>`); // a browser drops one line break after the tag

/** A page around one picture, video or sound. */
export function mediaPage(file: string): string {
  const parts = file.split("/"), source = `src="${escapeHtml(parts.map(encodeURIComponent).join("/"))}"`, name = escapeHtml(parts.at(-1)!), tag = mediaTag(file);
  const element = tag === "img" ? `<img ${source} alt="${name}">` : `<${tag} ${source} aria-label="${name}" controls playsinline preload="metadata"></${tag}>`;
  return filePage(`${inDark(`--behind:${tokens.black}`)}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--behind,${tokens.mediaBackground})}img,video{max-width:100%;max-height:100vh;object-fit:contain}audio{width:min(480px,90%)}`, element);
}
