import { useLocalJson, readLocal, writeLocal } from "@reslope/ui/local-store";
import type { Presentation } from "./presentation";

const KEY = "reslope:pinned-folders", NONE: Record<string, string[]> = {};

function parse(raw: string | null): Record<string, string[]> {
  try {
    const kept: unknown = JSON.parse(raw ?? "null");
    if (!kept || typeof kept !== "object") return NONE;
    return Object.fromEntries(Object.entries(kept).filter(([, ids]) => Array.isArray(ids) && ids.every(id => typeof id === "string")));
  } catch { return NONE; }
}

/**
 * The collections and filters an account keeps in the sidebar of this browser, under a digest of the account. Of a collection only the id is stored, of a filter its address.
 * The names come from the account's own list, so a collection that is gone or belongs to somebody else shows nothing.
 */
export function usePinnedCollections({ viewer, anonymous, folders = [] }: Partial<Pick<Presentation, "viewer" | "anonymous" | "folders">>) {
  const owner = viewer?.identityDigest ?? (anonymous && "local");
  const all = useLocalJson(KEY, parse, NONE);
  const ids = (owner && Object.hasOwn(all, owner) && all[owner]) || [];
  function toggle(id: string) {
    if (!owner) return;
    const now = parse(readLocal(KEY)), mine = (Object.hasOwn(now, owner) ? now[owner]! : []).filter(kept => kept === id || kept.startsWith("?") || folders.some(folder => folder.id === kept));
    writeLocal(KEY, JSON.stringify({ ...now, [owner]: mine.includes(id) ? mine.filter(kept => kept !== id) : [...mine, id] }));
  }
  return { pinned: ids.flatMap(id => folders.find(folder => folder.id === id) ?? []), filters: ids.filter(id => id.startsWith("?")),
    /** Whether there is somebody to keep them for. */
    mine: Boolean(owner), has: (id: string) => ids.includes(id), toggle };
}
export type PinnedCollections = ReturnType<typeof usePinnedCollections>;
