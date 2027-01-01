import tokens from "@/lib/server-tokens.generated.json" with { type: "json" };
import type { DocumentFormat, DocumentMeta, UploadFile } from "@/lib/types";

export const DOCUMENT_ENTRY = "index.html";
export const ORIGINAL_DIR = "original";
const PREVIEW_PDF = "preview.pdf";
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
body { margin: 0; min-height: 100vh; background: ${tokens.viewer.canvas}; color: ${tokens.lightText}; font-family: -apple-system, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif; }
${style}</style>
</head>
<body>
${body}
</body>
</html>`;

const viewer = tokens.viewer;

/** Use relative URLs so the preview's version and access key stay in the base path. */
function pdfFrame(name: string, original: string, file: string, packaged = false, forApp = false): string {
  const download = packaged || forApp ? "" : `<a href="${escapeHtml(encodePath(original) + DOWNLOAD)}">Download original</a>`;
  const help = forApp ? "If the preview is blank, open the artifact in your browser." : packaged ? "If the preview is blank, open the PDF from the downloaded package." : "If the preview is blank, download the original.";
  const record = JSON.stringify({ file: encodePath(file), original: encodePath(original), name }).replaceAll("<", "\\u003c");
  return page(name, `body { display: flex; flex-direction: column; height: 100vh; }
header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px; font-size: ${viewer.label}; }
a { flex: none; color: ${viewer.link}; }
iframe { flex: 1; border: 0; width: 100%; }
`, `<header>${help}${download}</header>
<iframe title="${escapeHtml(name)}" src="${escapeHtml(encodePath(file))}?__artifact_inline=1"></iframe>
<script type="application/json" id="doc-config">${record}</script>`);
}

/** Cards use a static cover instead of loading the entire PDF. */
const posterPage = (name: string) => page(name, `#stage { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; min-height: 100vh; padding: 16px; text-align: center; }
.glyph { font-size: ${viewer.posterGlyph}; }
.name { max-width: 90%; font-size: ${viewer.posterTitle}; font-weight: 600; line-height: 1.5; word-break: break-all; }
`, `<div id="stage"><div class="glyph" aria-hidden="true">📄</div><div class="name">${escapeHtml(name)}</div></div>`);

const downloadPage = ({ originalName, originalRelpath, format }: DocumentMeta, size: number, note?: string) => page(originalName, `.card { max-width: 460px; margin: 16vh auto 0; padding: 34px 34px 30px; border: 1px solid ${viewer.border}; border-radius: ${viewer.small}; background: ${viewer.panel}; text-align: center; }
.glyph { margin-bottom: 14px; font-size: ${viewer.glyph}; }
.fname { font-size: ${viewer.filename}; font-weight: 650; line-height: 1.5; word-break: break-all; }
.fmeta { margin: 8px 0 22px; color: ${viewer.quiet}; font-size: ${viewer.metadata}; }
.get { display: inline-block; padding: 9px 26px; border-radius: ${viewer.radius}; background: ${viewer.action}; color: ${tokens.paper}; font-size: ${viewer.label}; font-weight: 600; text-decoration: none; }
.get:hover { background: ${viewer.actionHover}; }
.note { margin-top: 20px; color: ${viewer.quiet}; font-size: ${viewer.small}; line-height: 1.7; }
`, `<div class="card">
<div class="glyph" aria-hidden="true">📄</div>
<div class="fname">${escapeHtml(originalName)}</div>
<div class="fmeta">${LABELS[format]} · ${sizeLabel(size)}</div>
<a class="get" href="${escapeHtml(encodePath(originalRelpath))}">Download file</a>
${note ? `<div class="note">${escapeHtml(note)}</div>` : ""}
</div>`);

/** Whether a stored document has a PDF preview. Without a PDF its page only offers the original. */
export const hasViewer = (files: readonly string[]) => files.some(path => /\.pdf$/i.test(path));

/** The files made for a document, without the original: a large upload is already stored and must not be read into memory. */
export function buildDocumentWrapperFiles(meta: DocumentMeta, originalSize: number, preview: Uint8Array | null, note?: string): UploadFile[] {
  const shown = meta.format === "pdf" ? meta.originalRelpath : preview && PREVIEW_PDF;
  const html = shown ? pdfFrame(meta.originalName, meta.originalRelpath, shown) : downloadPage(meta, originalSize, note);
  const entry = { relpath: DOCUMENT_ENTRY, bytes: new TextEncoder().encode(html) };
  return shown === PREVIEW_PDF && preview ? [entry, { relpath: PREVIEW_PDF, bytes: preview }] : [entry];
}

export function buildDocumentFiles(meta: DocumentMeta, original: Uint8Array, preview: Uint8Array | null, note?: string): UploadFile[] {
  return [...buildDocumentWrapperFiles(meta, original.byteLength, preview, note), { relpath: meta.originalRelpath, bytes: original }];
}

/** Rebuilds old and new document pages from their stored records. Null for any other page. */
export function refreshDocumentWrapper(html: string, thumbnail = false, forApp = false): string | null {
  const record = /<script\b[^>]*\bid="doc-config"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1];
  if (!record) return null;
  try {
    const { file, original, name } = JSON.parse(record) as Record<string, unknown>;
    if (typeof file !== "string" || typeof original !== "string" || typeof name !== "string") return null;
    return thumbnail ? posterPage(name) : pdfFrame(name, decodePath(original), decodePath(file), false, forApp);
  } catch {
    return null;
  }
}

/** Shows a PDF that is one of an artifact's files. A package gives out no single files, so there the page does not offer one. */
export function bundledPdfPage(path: string, { thumbnail = false, packaged = false, forApp = false } = {}): string {
  const name = path.split("/").pop()!;
  return thumbnail ? posterPage(name) : pdfFrame(name, path, path, packaged, forApp);
}

const insteadPage = (title: string, text: string, start: string) => page(title, `body { display: grid; place-content: center; gap: 12px; padding: 24px; text-align: center; }
p { margin: 0; overflow-wrap: anywhere; }
a { color: ${viewer.fallbackLink}; padding: 12px; }
`, `<p>${escapeHtml(text)}</p>
<a href="${escapeHtml(start)}">Open the start page</a>`);
/** Stands where a link in an artifact leads to a page that the artifact does not have. */
export const missingPage = (name: string, start: string) => insteadPage("Page not found", `This artifact has no page ${name}.`, start);
/** Stands where a link in a package leads to a file that the preview does not open. */
export const unopenedPage = (name: string, start: string) =>
  insteadPage("This file does not open here", `${name} does not open here. It is in the download of the whole artifact.`, start);

/** Apply the installation's current colors when serving a generated page.
 * Stored wrappers predate the setting, and an upload's own HTML keeps its own styles. */
export function styleDocumentPage(html: string, look?: { tokens: string; styles: string }, directory = false): string {
  if (!look?.styles) return html;
  const base = directory ? "" : `<style>${look.tokens}
body{background:var(--background);color:var(--foreground)}
.card{background:var(--card);color:var(--card-foreground);border-color:var(--border)}
.fmeta,.note{color:var(--muted-foreground)}
a{color:var(--foreground);text-decoration-color:var(--ring)}
.get{background:var(--primary);color:var(--primary-foreground)}
.get:hover{background:var(--secondary);color:var(--secondary-foreground)}
:focus-visible{outline-color:var(--ring)}</style>`;
  return html.replace("</head>", () => `${base}<style>${look.styles}</style></head>`);
}
