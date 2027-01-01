import type { CommentAnchor, CommentContext } from "@reslope/contracts/discussions/contracts";
import { cut, fail } from "./model";

export interface EvidenceFile { path: string; size: number }

/** The stored files of one version, limited to those its preview serves. */
export interface EvidenceSource {
  /** Throws for an unsafe path. */
  find(path: string): Promise<EvidenceFile | null>;
  read(file: EvidenceFile, limit?: number): Promise<Uint8Array>;
  /** `readings` are the texts a quote may come from, because previews differ in what they skip. */
  html(source: string): { summary: string; readings: string[] };
}

const EXCERPT = 2_000, HTML = 2 * 1024 * 1024;
const FILES = {
  html: [/\.html?$/i, "HTML anchor requires an HTML file"],
  image: [/\.(png|jpe?g|webp|gif|avif|svg)$/i, "Image anchor requires an image file"],
} as const;
const invalid = (message: string) => fail(400, message);
const tidy = (text: string) => text.replace(/\s+/g, " ").trim();
const utf8 = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
export const EMPTY_CONTEXT: CommentContext = { schemaVersion: 1, excerpt: null, originalFilePath: null, rendition: null, assetIds: [] };

/** What a comment says about its artifact. It comes from the stored file, never from the client's word. */
export async function readEvidence(source: EvidenceSource, anchor: CommentAnchor, document: { entry: string } | null): Promise<CommentContext> {
  const file = await source.find(anchor.filePath) ?? invalid("Comment file does not exist");
  if (anchor.kind === "pdf") return invalid("PDF page comments are unavailable. Use a whole-document comment.");
  if (anchor.kind === "html" && document) invalid("Document previews require whole-document anchors");
  if (anchor.kind !== "document" && !FILES[anchor.kind][0].test(file.path)) invalid(FILES[anchor.kind][1]);
  const given = "quote" in anchor ? anchor.quote : undefined, parts = [given?.exact, given?.end].map(part => tidy(part ?? "")).filter(Boolean);
  const quote = parts.join(" … "), holds = (text: string) => containsInOrder(text, parts);
  if (anchor.kind === "image") {
    if (!isImage(file.path, await source.read(file, 16 * 1024))) invalid("Image file format is invalid");
    return EMPTY_CONTEXT;
  }
  if (!FILES.html[0].test(file.path)) return EMPTY_CONTEXT;
  const { summary, readings } = source.html(utf8(await source.read(file, HTML)));
  const excerpt = anchor.kind === "document" ? tidy(summary) : readings.some(holds) ? quote : "";
  return { ...EMPTY_CONTEXT, excerpt: cut(excerpt, EXCERPT) || null };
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
