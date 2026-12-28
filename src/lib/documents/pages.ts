import type { DocumentFormat, DocumentMeta, UploadFile } from "@/lib/types";
import { viewerScript } from "./viewer";

export const DOCUMENT_ENTRY = "index.html";
export const ORIGINAL_DIR = "original";
const PREVIEW_PDF = "preview.pdf";
/** Without this the browser would open a PDF that is not in `original/` in another viewer. */
const DOWNLOAD = "?__artifact_download=1";

const LABELS: Record<DocumentFormat, string> = {
  pdf: "PDF document", pptx: "PowerPoint presentation", ppt: "PowerPoint presentation (legacy format)",
  docx: "Word document", doc: "Word document (legacy format)",
};

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const escapeHtml = (value: string) => value.replace(/[&<>"]/g, char => ENTITIES[char]);
const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");
const decodePath = (path: string) => path.split("/").map(part => { try { return decodeURIComponent(part); } catch { return part; } }).join("/");

function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
}

const page = (title: string, style: string, body: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; background: #22252a; color: #e8e6e1; font-family: -apple-system, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif; }
${style}</style>
</head>
<body>
${body}
</body>
</html>`;

// The .textLayer rules are the ones PDF.js needs to put selectable text over a drawn page.
const VIEWER_STYLE = `.bar { position: sticky; top: 0; z-index: 10; display: flex; align-items: center; gap: 10px; padding: 8px 14px; background: #2c3037; border-bottom: 1px solid #3a3f47; }
.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; font-weight: 600; }
#pages, #shbar { color: #9aa0a8; font-size: 12px; font-variant-numeric: tabular-nums; white-space: nowrap; }
button, #dl { padding: 4px 10px; border: 1px solid #4a505a; border-radius: 6px; background: #343943; color: #e8e6e1; font: inherit; font-size: 12px; cursor: pointer; }
button:hover { background: #3d434e; }
#dl { padding: 4px 12px; border-color: #5a80a8; background: #33455c; color: #cfe0f2; text-decoration: none; white-space: nowrap; }
#dl:hover { background: #3a4a5e; }
@media (max-width: 480px) { .bar { flex-wrap: wrap; gap: 6px; padding: 6px 10px; } .name { flex-basis: 70%; } }
@media (pointer: coarse) { .bar button, #dl, #shx { min-width: 44px; min-height: 44px; } #dl { display: inline-flex; align-items: center; } }
#stage { padding: 18px 0 40px; }
.pdf-page { position: relative; width: fit-content; margin: 0 auto 14px; }
.pg { display: block; background: #fff; box-shadow: 0 2px 10px rgba(0,0,0,.45); }
.textLayer { position: absolute; inset: 0; overflow: clip; line-height: 1; text-align: initial; transform-origin: 0 0; text-size-adjust: none; forced-color-adjust: none; --scale-round-x: 1px; --scale-round-y: 1px; --min-font-size: 1; --text-scale-factor: calc(var(--total-scale-factor) * var(--min-font-size)); --min-font-size-inv: calc(1 / var(--min-font-size)); }
.textLayer[data-main-rotation="90"] { transform: rotate(90deg) translateY(-100%); }
.textLayer[data-main-rotation="180"] { transform: rotate(180deg) translate(-100%, -100%); }
.textLayer[data-main-rotation="270"] { transform: rotate(270deg) translateX(-100%); }
.textLayer :is(span, br) { position: absolute; color: transparent; white-space: pre; cursor: text; transform-origin: 0 0; user-select: text; }
.textLayer > :not(.markedContent), .textLayer .markedContent span:not(.markedContent) { --font-height: 0; --scale-x: 1; --rotate: 0deg; font-size: calc(var(--text-scale-factor) * var(--font-height)); transform: rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv)); }
.textLayer .markedContent { display: contents; }
.textLayer .link { position: absolute; transform: none; min-width: 0; min-height: 0; padding: 0; border: 0; border-radius: 2px; background: none; cursor: pointer; }
.textLayer .link:hover { background: rgba(60,120,200,.18); }
.textLayer .link:focus-visible { outline: 2px solid #3c78c8; }
.textLayer ::selection { background: rgba(85,115,65,.3); }
/* A sign of life before any script has arrived. A fast document never shows it. */
#wait { position: fixed; top: 40%; left: 50%; z-index: 5; padding: 8px 14px; border-radius: 8px; background: rgba(30,32,36,.85); color: #e8e6e1; font-size: 13px; white-space: nowrap; pointer-events: none; transform: translateX(-50%); animation: wait .2s .3s both; }
@keyframes wait { from { opacity: 0; } }
#err { display: none; max-width: 560px; margin: 12vh auto; padding: 24px; text-align: center; }
#errtitle { margin-bottom: 8px; font-size: 15px; font-weight: 600; }
#errmsg { margin-bottom: 18px; color: #9aa0a8; font-size: 13px; }
#err a { color: #9ec2e8; }
#show { position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center; background: #000; cursor: pointer; }
#show[hidden], #wait[hidden] { display: none; }
#slide { max-width: 100vw; max-height: 100vh; }
#shbar { position: fixed; top: 10px; right: 12px; display: flex; align-items: center; gap: 10px; padding: 6px 10px; border-radius: 8px; background: rgba(30,32,36,.75); cursor: default; }
#shx { padding: 3px 10px; }
`;

/** In a phone app the page fills the screen under the app's own controls. Two fingers zoom, and the app takes no downloads. */
const APP_STYLE = `
.bar { display: none; }
#stage { padding-top: 12px; }
@media (prefers-color-scheme: light) {
  body { background: #e4e4e6; color: #1b1b1f; }
  .pg { box-shadow: 0 1px 4px rgba(0,0,0,.15); }
  #errmsg { color: #55555c; }
}
`;

function viewerPage(mount: string, name: string, original: string, file: string, forApp = false, offersOriginal = true): string {
  const download = escapeHtml(encodePath(original) + DOWNLOAD);
  // `refreshDocumentWrapper` reads this record back, so its id and fields must stay as they are.
  const record = JSON.stringify({ file: encodePath(file), original: encodePath(original), name }).replaceAll("<", "\\u003c");
  return page(name, forApp ? VIEWER_STYLE + APP_STYLE : VIEWER_STYLE, `<div class="bar">
<span class="name">${escapeHtml(name)}</span>
<span id="pages"></span>
<button type="button" id="play" title="Play full screen page by page: →/←/Space to turn pages, Esc to exit">Play</button>
<button type="button" id="zo" aria-label="Zoom out">−</button>
<button type="button" id="zi" aria-label="Zoom in">＋</button>
${offersOriginal ? `<a id="dl" href="${download}">Download original</a>
` : ""}</div>
<div id="stage"></div>
<div id="wait" role="status">Opening the document…</div>
<div id="err"><div id="errtitle"></div><div id="errmsg"></div>${forApp || !offersOriginal ? "" : `<a href="${download}">Download the original to view it</a>`}</div>
<div id="show" hidden aria-label="Presentation mode" role="dialog"><canvas id="slide"></canvas><div id="shbar"><span id="shpg"></span><button type="button" id="shx">Exit</button></div></div>
<script type="application/json" id="doc-config">${record}</script>
${viewerScript(mount)}`);
}

/** Stands in for the viewer in a card, where drawing the PDF would slow down the page around it. */
const posterPage = (name: string) => page(name, `#stage { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; min-height: 100vh; padding: 16px; text-align: center; }
.glyph { font-size: 56px; }
.name { max-width: 90%; font-size: 20px; font-weight: 600; line-height: 1.5; word-break: break-all; }
`, `<div id="stage"><div class="glyph" aria-hidden="true">📄</div><div class="name">${escapeHtml(name)}</div></div>`);

const downloadPage = ({ originalName, originalRelpath, format }: DocumentMeta, size: number, note?: string) => page(originalName, `.card { max-width: 460px; margin: 16vh auto 0; padding: 34px 34px 30px; border: 1px solid #3a3f47; border-radius: 12px; background: #2c3037; text-align: center; }
.glyph { margin-bottom: 14px; font-size: 40px; }
.fname { font-size: 16px; font-weight: 650; line-height: 1.5; word-break: break-all; }
.fmeta { margin: 8px 0 22px; color: #9aa0a8; font-size: 12.5px; }
.get { display: inline-block; padding: 9px 26px; border-radius: 8px; background: #4a6d96; color: #fff; font-size: 14px; font-weight: 600; text-decoration: none; }
.get:hover { background: #557aa6; }
.note { margin-top: 20px; color: #8a9098; font-size: 12px; line-height: 1.7; }
`, `<div class="card">
<div class="glyph" aria-hidden="true">📄</div>
<div class="fname">${escapeHtml(originalName)}</div>
<div class="fmeta">${LABELS[format]} · ${sizeLabel(size)}</div>
<a class="get" href="${escapeHtml(encodePath(originalRelpath))}">Download file</a>
${note ? `<div class="note">${escapeHtml(note)}</div>` : ""}
</div>`);

/** Whether a stored document has a viewer, by its files. Without a PDF its page only offers the original. */
export const hasViewer = (files: readonly string[]) => files.some(path => /\.pdf$/i.test(path));

/** The files made for a document, without the original: a large upload is already stored and must not be read into memory. */
export function buildDocumentWrapperFiles(mount: string, meta: DocumentMeta, originalSize: number, preview: Uint8Array | null, note?: string): UploadFile[] {
  const shown = meta.format === "pdf" ? meta.originalRelpath : preview && PREVIEW_PDF;
  const html = shown ? viewerPage(mount, meta.originalName, meta.originalRelpath, shown) : downloadPage(meta, originalSize, note);
  const entry = { relpath: DOCUMENT_ENTRY, bytes: new TextEncoder().encode(html) };
  return shown === PREVIEW_PDF && preview ? [entry, { relpath: PREVIEW_PDF, bytes: preview }] : [entry];
}

export function buildDocumentFiles(mount: string, meta: DocumentMeta, original: Uint8Array, preview: Uint8Array | null, note?: string): UploadFile[] {
  return [...buildDocumentWrapperFiles(mount, meta, original.byteLength, preview, note), { relpath: meta.originalRelpath, bytes: original }];
}

/** Rebuilds a stored viewer page from its record, so documents published earlier get the current viewer. Null for any other page. */
export function refreshDocumentWrapper(mount: string, html: string, thumbnail = false, forApp = false): string | null {
  const record = /<script\b[^>]*\bid="doc-config"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1];
  if (!record) return null;
  try {
    const { file, original, name } = JSON.parse(record) as Record<string, unknown>;
    if (typeof file !== "string" || typeof original !== "string" || typeof name !== "string") return null;
    return thumbnail ? posterPage(name) : viewerPage(mount, name, decodePath(original), decodePath(file), forApp);
  } catch {
    return null;
  }
}

/** Shows a PDF that is one of an artifact's files. A package gives out no single files, so there the page does not offer one. */
export function bundledPdfViewer(mount: string, path: string, { thumbnail = false, forApp = false, packaged = false } = {}): string {
  const name = path.split("/").pop()!;
  return thumbnail ? posterPage(name) : viewerPage(mount, name, path, path, forApp, !packaged);
}

const insteadPage = (title: string, text: string, start: string) => page(title, `body { display: grid; place-content: center; gap: 12px; padding: 24px; text-align: center; }
p { margin: 0; overflow-wrap: anywhere; }
a { color: #8fc1f0; padding: 12px; }
`, `<p>${escapeHtml(text)}</p>
<a href="${escapeHtml(start)}">Open the start page</a>`);
/** Stands where a link in an artifact leads to a page that the artifact does not have. */
export const missingPage = (name: string, start: string) => insteadPage("Page not found", `This artifact has no page ${name}.`, start);
/** Stands where a link in a package leads to a file that the preview does not open. */
export const unopenedPage = (name: string, start: string) =>
  insteadPage("This file does not open here", `${name} does not open here. It is in the download of the whole artifact.`, start);
