import type { CommentAnchor, CommentContext } from "@reslope/contracts/discussions/contracts";
import { cut, fail } from "./model";

/** Text on a PDF page. The box uses fractions of the page as it is displayed. */
export interface PdfText { text: string; left: number; top: number; right: number; bottom: number }

export interface EvidenceFile { path: string; size: number }

/** The stored files of one version, limited to those its preview serves. */
export interface EvidenceSource {
  /** Throws for an unsafe path. */
  find(path: string): Promise<EvidenceFile | null>;
  read(file: EvidenceFile, limit?: number): Promise<Uint8Array>;
  /** `readings` are the texts a quote may come from, because previews differ in what they skip. */
  html(source: string): { summary: string; readings: string[] };
  pdfPage(bytes: Uint8Array, page: number): Promise<PdfText[] | null>;
  digest(bytes: Uint8Array): string;
}

const EXCERPT = 2_000, HTML = 2 * 1024 * 1024, PDF = 40 * 1024 * 1024;
const FILES = {
  html: [/\.html?$/i, "HTML anchor requires an HTML file"],
  image: [/\.(png|jpe?g|webp|gif|avif|svg)$/i, "Image anchor requires an image file"],
  pdf: [/\.pdf$/i, "PDF anchor requires a PDF file"],
} as const;
const invalid = (message: string) => fail(400, message);
const tidy = (text: string) => text.replace(/\s+/g, " ").trim();
const utf8 = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
export const EMPTY_CONTEXT: CommentContext = { schemaVersion: 1, excerpt: null, originalFilePath: null, rendition: null, assetIds: [] };

/** What a comment says about its artifact. It comes from the stored file, never from the client's word. */
export async function readEvidence(source: EvidenceSource, anchor: CommentAnchor, document: { entry: string } | null): Promise<CommentContext> {
  const file = await source.find(anchor.filePath) ?? invalid("Comment file does not exist");
  if (anchor.kind === "html" && document) invalid("Document previews require PDF or whole-document anchors");
  if (anchor.kind !== "document" && !FILES[anchor.kind][0].test(file.path)) invalid(FILES[anchor.kind][1]);
  const given = "quote" in anchor ? anchor.quote : undefined, parts = [given?.exact, given?.end].map(part => tidy(part ?? "")).filter(Boolean);
  const quote = parts.join(" … "), holds = (text: string) => containsInOrder(text, parts);
  if (anchor.kind === "image") {
    if (!isImage(file.path, await source.read(file, 16 * 1024))) invalid("Image file format is invalid");
    return EMPTY_CONTEXT;
  }
  if (anchor.kind !== "pdf") {
    if (!FILES.html[0].test(file.path)) return EMPTY_CONTEXT;
    const { summary, readings } = source.html(utf8(await source.read(file, HTML)));
    const excerpt = anchor.kind === "document" ? tidy(summary) : readings.some(holds) ? quote : "";
    return { ...EMPTY_CONTEXT, excerpt: cut(excerpt, EXCERPT) || null };
  }
  if (file.size > PDF) invalid("PDF is too large for page validation; use a whole-document comment");
  const bytes = await source.read(file), sha256 = source.digest(bytes);
  const page = await source.pdfPage(bytes, anchor.page).catch(() => invalid("PDF page could not be validated; use a whole-document comment"));
  if (!page) return invalid("Comment page does not exist");
  const { region } = anchor, { x, y, width, height } = region.kind === "rect" ? region.rect
    : { x: region.point.x - .08, y: region.point.y - .04, width: .16, height: .08 };
  const text = tidy(page.filter(item => item.right >= x && item.left <= x + width && item.bottom >= y && item.top <= y + height).map(item => item.text).join(" "));
  return {
    ...EMPTY_CONTEXT, excerpt: cut(holds(text) ? quote : text, EXCERPT) || null,
    rendition: { filePath: file.path, sha256 }, originalFilePath: document && await originalOf(source, document.entry, file.path),
  };
}

/** Browsers and parsers put different gaps between elements, so only the characters are compared. */
function containsInOrder(text: string, parts: string[]) {
  const compact = (value: string) => value.replace(/\s+/g, ""), whole = compact(text);
  let from = 0;
  return parts.length > 0 && parts.map(compact).every(part => {
    const at = whole.indexOf(part, from);
    from = at + part.length;
    return at >= 0;
  });
}

function isImage(path: string, bytes: Uint8Array) {
  const head = String.fromCharCode(...bytes);
  return ["\x89PNG\r\n\x1a\n", "\xff\xd8\xff", "GIF87a", "GIF89a"].some(signature => head.startsWith(signature))
    || /^(RIFF[^]{4}WEBP|[^]{4}ftyp[^]{0,28}avi[fs])/.test(head) || (/\.svg$/i.test(path) && /<svg[\s>]/i.test(head));
}

/** The office file behind a converted PDF, as the document wrapper names it. */
async function originalOf(source: EvidenceSource, entry: string, rendition: string) {
  try {
    const wrapper = await source.find(entry);
    if (!wrapper || wrapper.size > HTML) return null;
    const island = utf8(await source.read(wrapper)).match(/<script\b[^>]*\bid="doc-config"[^>]*>([^]*?)<\/script>/)?.[1];
    const { file, original } = JSON.parse(island ?? "{}");
    if ((await source.find(decodeURIComponent(file)))?.path !== rendition) return null;
    return (await source.find(decodeURIComponent(original)))?.path ?? null;
  } catch { return null; }
}
