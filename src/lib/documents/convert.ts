import type { NormalizedUpload } from "@/lib/types";
import { sniffsAsDocument } from "./formats";
import { buildDocumentFiles } from "./pages";

/** A failure whose message the reader may see. */
export class ConversionError extends Error {
  name = "ConversionError";
}

export interface Converter {
  toPdf(filename: string, bytes: Uint8Array, signal: AbortSignal): Promise<Uint8Array>;
}

/** Shares a few places at the converter, first come, first served. The caller gives its place back by calling the result. */
export function createQueue() {
  const waiting: (() => void)[] = [];
  let busy = 0;
  return async (places: number, timeoutMs: number): Promise<() => void> => {
    if (busy < places) busy++;
    else {
      if (waiting.length >= places * 10) throw new ConversionError("The conversion queue is full");
      await new Promise<void>((resolve, reject) => {
        const enter = () => { clearTimeout(timer); resolve(); };
        const timer = setTimeout(() => {
          waiting.splice(waiting.indexOf(enter), 1);
          reject(new ConversionError("Timed out waiting in the conversion queue"));
        }, timeoutMs);
        waiting.push(enter);
      });
    }
    return () => {
      const next = waiting.shift();
      if (next) next();
      else busy--;
    };
  };
}

export interface PreviewOptions {
  /** Where the platform is mounted, or an empty string. */
  mount: string;
  queue: ReturnType<typeof createQueue>;
  places: number;
  /** For waiting and converting together. */
  timeoutMs: number;
  limits: { maxBytes: number; maxFileBytes: number };
  report(problem: string, cause?: unknown): void;
}

/** Adds a PDF preview to an office upload. When that fails the page offers the original, so publishing never depends on the converter. */
export async function addPreview(upload: NormalizedUpload, converter: Converter, { mount, queue, places, timeoutMs, limits, report }: PreviewOptions): Promise<NormalizedUpload> {
  const meta = upload.document, original = meta && upload.files.find(file => file.relpath === meta.originalRelpath);
  if (!original || meta.format === "pdf") return upload;
  const build = (pdf: Uint8Array | null, note?: string) => ({ ...upload, files: buildDocumentFiles(mount, meta, original.bytes, pdf, note) });
  const deadline = Date.now() + timeoutMs;
  try {
    const leave = await queue(places, timeoutMs);
    let pdf: Uint8Array;
    try {
      const left = deadline - Date.now();
      if (left < Math.min(2000, timeoutMs / 4)) throw new ConversionError("Waiting in the conversion queue used up the time budget");
      pdf = await converter.toPdf(meta.originalName, original.bytes, AbortSignal.timeout(left));
    } finally {
      leave();
    }
    if (!sniffsAsDocument("pdf", pdf)) throw new ConversionError("The converter did not return a PDF");
    const converted = build(pdf);
    if (pdf.byteLength <= limits.maxFileBytes && converted.files.reduce((sum, file) => sum + file.bytes.byteLength, 0) <= limits.maxBytes) return converted;
    report(`${meta.originalName}: the preview of ${pdf.byteLength} bytes is over the size limits`);
    return build(null, `The converted preview is too large (about ${Math.ceil(pdf.byteLength / 1048576)}MB) and exceeds the site size limit, so only the original is available for download`);
  } catch (error) {
    const reason = error instanceof ConversionError ? error.message : "Conversion failed";
    report(`${meta.originalName}: ${reason}`, error instanceof ConversionError ? error.cause : error);
    return build(null, `${reason} · Re-upload to retry, or download the original to view it`);
  }
}
