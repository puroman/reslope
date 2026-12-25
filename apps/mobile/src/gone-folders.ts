import type { Folder } from "@/data";
import type { Changes } from "@/screens/feed";

const gone = new Set<string>(), listeners = new Set<() => void>();

/** The page of a folder found out that somebody has deleted it. */
export function folderGone(id: string) {
  gone.add(id);
  for (const listener of listeners) listener();
}

/** Leaves these out of a list of folders that is still open, until the server's next list. */
export const withoutGone: Changes<Folder> = {
  subscribe(listener) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  asking() {
    const known = [...gone];
    return () => { for (const id of known) gone.delete(id); };
  },
  apply: (pinned, items) => ({ pinned, items: items.filter(({ id }) => !gone.has(id)) }),
};
