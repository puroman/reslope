import type { DocumentFormat } from "@/lib/types";

const FORMATS: Record<string, DocumentFormat> = { ".pdf": "pdf", ".pptx": "pptx", ".ppt": "ppt", ".docx": "docx", ".doc": "doc" };
const EXTENSION = /\.[a-z0-9]+$/i;

export function documentFormatOf(filename: string): DocumentFormat | null {
  return FORMATS[EXTENSION.exec(filename)?.[0].toLowerCase() ?? ""] ?? null;
}

export function documentTitleOf(filename: string): string {
  const name = filename.split("/").pop()!;
  return name.replace(EXTENSION, "").trim() || name;
}

/** Whether the files of an archive are the parts of one .docx or .pptx file. */
export function looksLikeOpcPackage(names: readonly string[]): boolean {
  return names.some(name => name.split("/").pop() === "[Content_Types].xml");
}

const ZIP = "PK\x03\x04", OLE = "\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1", RTF = "{\\rtf";

/** Checks the first bytes. Word and PowerPoint open a newer file or RTF saved under the old extension, so those pass. */
export function sniffsAsDocument(format: DocumentFormat, bytes: Uint8Array): boolean {
  const start = Buffer.from(bytes.subarray(0, 1024)).toString("latin1");
  if (format === "pdf") return start.includes("%PDF-");
  return (format === "pptx" || format === "docx" ? [ZIP] : [OLE, RTF, ZIP]).some(signature => start.startsWith(signature));
}
