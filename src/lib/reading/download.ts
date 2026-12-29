import type { ArchiveFormat } from "@reslope/contracts/package-contract";

export const ARCHIVE_TYPES: Record<ArchiveFormat, string> = {
  zip: "application/zip", rar: "application/vnd.rar", tar: "application/x-tar", "tar.gz": "application/gzip", "7z": "application/x-7z-compressed",
};

export interface Download {
  name: string;
  type: string;
  versionId: string;
  /** Set when the length is known before the bytes are sent. */
  size?: number;
  cache?: string;
}

/** The name is always percent-encoded, so no character in it can end the header or start another. */
export function downloadHeaders({ name, type, versionId, size, cache = "private, no-store" }: Download): Record<string, string> {
  return {
    "content-type": type,
    "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
    // Bun drops `content-length` from an answer that it streams.
    ...(size !== undefined && { "content-length": String(size), "x-artifact-size": String(size) }),
    "x-artifact-version": versionId,
    "cache-control": cache,
  };
}
