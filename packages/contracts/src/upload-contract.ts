/** The largest upload a server accepts. It names what else it supports; an older server leaves those fields out. */
export interface UploadLimits {
  maxBytes: number;
  maxFileBytes: number;
  maxFiles: number;
  archiveMaxBytes?: number;
  archiveChunkBytes?: number;
  archiveChunks?: number;
  packageUploads?: number;
  packagePaths?: number;
  asyncPackages?: number;
  shellUploads?: number;
}

const megabytes = (count: number) => count * 1024 * 1024;
export const DEFAULT_UPLOAD_LIMITS: UploadLimits = { maxBytes: megabytes(300), maxFileBytes: megabytes(250), maxFiles: 2000 };
export const DEFAULT_INLINE_BODY_MAX_BYTES = megabytes(24);
/** Leaves room for what the encoding of a request adds. */
export const BROWSER_INLINE_PAYLOAD_MAX_BYTES = megabytes(20);

export type UploadFileKind = "html" | "document" | "zip";
export const DOCUMENT_EXTENSIONS = new Set([".pdf", ".pptx", ".ppt", ".docx", ".doc"]);

export function uploadFileKind(name: string): UploadFileKind | undefined {
  const extension = name.match(/\.[^./\\]+$/)?.[0].toLowerCase() ?? "";
  if (DOCUMENT_EXTENSIONS.has(extension)) return "document";
  if (extension === ".zip") return "zip";
  return extension === ".html" || extension === ".htm" ? "html" : undefined;
}

export const supportsChunkedSingleFile = (name: string) => /\.(?:html|pdf)$/i.test(name);

/** The server refused the request because of its size and changed nothing, so the files can be sent in parts instead. */
export function isInlineUploadRejection(status: number, body: unknown): boolean {
  const { code, effect } = (body ?? {}) as { code?: unknown; effect?: unknown };
  return status === 413 && code === "inline_upload_too_large" && effect === "none";
}
