import type { Receipt } from "./index";

/** Stored among the receipts of a file sent in chunks: every chunk arrived, and the file was joined. */
export const SEALED: Receipt = { relpath: "mcp-complete", bytes: 0 };
export const JOINED: Receipt = { relpath: "mcp-assembled", bytes: 0 };

export function chunkState(receipts: readonly Receipt[]) {
  const has = (marker: Receipt) => receipts.some(file => file.relpath === marker.relpath);
  const chunks = receipts.filter(file => file.relpath !== SEALED.relpath && file.relpath !== JOINED.relpath);
  return { chunks, bytes: chunks.reduce((sum, chunk) => sum + chunk.bytes, 0), sealed: has(SEALED), joined: has(JOINED) };
}
