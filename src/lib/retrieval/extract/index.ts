import { htmlContentText, htmlToText } from "./markup";
import { officeToText } from "./documents";
import { pdfText } from "./documents";
import { plainText } from "./characters";

export { htmlContentText, htmlToText, officeToText, plainText };
export { decodeTokenText, replaceLongBase64Runs } from "./characters";
export { pdfToText } from "./documents";

export const MAX_DOCUMENT_BYTES = 40 * 1024 * 1024;

export const TEXT_EXTENSIONS = /\.(html?|md|markdown|txt)$/i;
export const SCRIPT_DATA_EXTENSIONS = /\.(js|mjs|cjs|json|csv|tsv|xml|svg|yml|yaml)$/i;
export const DOCUMENT_FILE_EXTENSIONS = /\.(pdf|docx|pptx)$/i;
export const SKIPPED_EXTRACTION_EXTENSIONS = /(\.min\.js|\.map)$/i;

export function isSkippedExtractionPath(path: string): boolean {
  return SKIPPED_EXTRACTION_EXTENSIONS.test(path);
}

export function isExtractablePath(path: string): boolean {
  return !isSkippedExtractionPath(path)
    && (TEXT_EXTENSIONS.test(path) || SCRIPT_DATA_EXTENSIONS.test(path) || DOCUMENT_FILE_EXTENSIONS.test(path));
}

export function extractionGate(path: string, document: boolean): "text" | "source" {
  if (DOCUMENT_FILE_EXTENSIONS.test(path)) return document ? "text" : "source";
  if (SCRIPT_DATA_EXTENSIONS.test(path)) return "source";
  return "text";
}

export function documentTextPath(files: readonly string[]): string | undefined {
  return files.find(path => path === "preview.pdf")
    ?? files.find(path => /^original\/.*\.pdf$/i.test(path))
    ?? files.find(path => /^original\/.*\.(docx|pptx)$/i.test(path));
}

type Extracted = { body: string; truncated?: boolean };
const extractors = {
  html: (bytes: Uint8Array) => ({ body: htmlContentText(new TextDecoder().decode(bytes)) }),
  plain: (bytes: Uint8Array) => ({ body: plainText(bytes) }),
  pdf: (bytes: Uint8Array) => pdfText(new Uint8Array(bytes)),
  docx: (bytes: Uint8Array) => ({ body: officeToText(bytes, "docx") }),
  pptx: (bytes: Uint8Array) => ({ body: officeToText(bytes, "pptx") }),
} satisfies Record<string, (bytes: Uint8Array) => Extracted | Promise<Extracted>>;

export type Extractor = keyof typeof extractors;

export function isDocumentExtractor(type: Extractor): boolean {
  return type === "pdf" || type === "docx" || type === "pptx";
}

export function extractorFor(path: string): Extractor {
  if (/\.html?$/i.test(path)) return "html";
  if (/\.pdf$/i.test(path)) return "pdf";
  if (/\.docx$/i.test(path)) return "docx";
  if (/\.pptx$/i.test(path)) return "pptx";
  return "plain";
}

export async function extractFile(type: Extractor, bytes: Uint8Array): Promise<Extracted> {
  return extractors[type](bytes);
}
