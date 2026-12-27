import type { Notice } from "@/data";
import type { Changes } from "@/screens/feed";

/** The person has read it, it can't be opened any more, or for a whole account: they have read all up to this time. */
type Mark = "read" | "gone" | number;
/** What came of a notice on this phone, by its account and id, and of a whole account without an id. */
const marked = new Map<string, Mark>(), listeners = new Set<() => void>();
const keyOf = (library: string, id: string) => `${library} ${id}`;

/** Read only once the server knows. */
export function markNotice(library: string, id: string, as: Mark) {
  const key = keyOf(library, id);
  // The server may say later that it has marked it as read.
  if (marked.get(key) !== "gone") marked.set(key, as);
  for (const listener of listeners) listener();
}

/** Shows that in the list of this account, until the server's next list has it. */
export const withMarks = (library: string): Changes<Notice> => ({
  subscribe(listener) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  asking() {
    const known = [...marked.keys()].filter(key => key.startsWith(keyOf(library, "")));
    return () => { for (const key of known) marked.delete(key); };
  },
  apply: (pinned, items) => ({ pinned, items: items.flatMap(each => {
    const as = marked.get(keyOf(library, each.id)), through = marked.get(keyOf(library, ""));
    return as === "gone" ? [] : as || each.createdAt <= Number(through) ? { ...each, read: true } : each;
  }) }),
});
