// Binds lib/documents to the conversion service and its settings.
import { appBasePath } from "@/lib/app-path";
import { config, limits } from "@/lib/config";
import { addPreview, ConversionError, createQueue, type Converter } from "@/lib/documents/convert";
import type { NormalizedUpload } from "@/lib/types";

/** Gotenberg runs LibreOffice behind an HTTP form. */
export const gotenberg = (baseUrl: string): Converter => ({
  async toPdf(filename, bytes, signal) {
    const form = new FormData();
    form.append("files", new File([new Uint8Array(bytes)], filename));
    let reached = false;
    try {
      const response = await fetch(`${baseUrl}/forms/libreoffice/convert`, { method: "POST", body: form, signal });
      reached = true;
      if (response.ok) return new Uint8Array(await response.arrayBuffer());
      throw new ConversionError(`Conversion failed (HTTP ${response.status})`, { cause: (await response.text()).slice(0, 500) });
    } catch (error) {
      if (error instanceof ConversionError) throw error;
      throw new ConversionError(signal.aborted ? "Conversion timed out" : reached ? "Conversion failed" : "Conversion service unreachable", { cause: error });
    }
  },
});

const queue = createQueue();

export async function applyDocumentConversion(upload: NormalizedUpload, converter = config.officePreviews ? gotenberg(config.gotenbergUrl) : null): Promise<NormalizedUpload> {
  return converter ? addPreview(upload, converter, {
    mount: appBasePath(), queue, places: config.convertConcurrency, timeoutMs: config.convertTimeoutMs, limits,
    report: (problem, cause = "") => console.error(`[convert] ${problem}`, cause),
  }) : upload;
}
