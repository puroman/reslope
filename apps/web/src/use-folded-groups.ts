import { readLocal, useLocalJson, writeLocal } from "@reslope/ui/local-store";

const KEY = "reslope:folded-groups", NONE: string[] = [];

function parse(raw: string | null): string[] {
  try {
    const kept: unknown = JSON.parse(raw ?? "null");
    return Array.isArray(kept) ? kept.filter(id => typeof id === "string") : NONE;
  } catch { return NONE; }
}

/** The groups of the sidebar that this browser keeps folded. */
export function useFoldedGroups() {
  const folded = useLocalJson(KEY, parse, NONE);
  return (id: string) => ({ folded: folded.includes(id), onToggleFold() {
    const now = parse(readLocal(KEY));
    writeLocal(KEY, JSON.stringify(now.includes(id) ? now.filter(kept => kept !== id) : [...now, id]));
  } });
}
