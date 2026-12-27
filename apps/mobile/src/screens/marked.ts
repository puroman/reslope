import type { Notice } from "@/data";
import type { Changes } from "@/screens/feed";

/** What came of a notice on this phone, by its account and id. */
const marked = new Map<string, "read" | "gone">(), listeners = new Set<() => void>();
const keyOf = (library: string, id: string) => `${library} ${id}`;

/** The person has read it, and the server knows, or it can't be opened any more. */
export function markNotice(library: string, id: string, as: "read" | "gone") {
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
    const as = marked.get(keyOf(library, each.id));
    return as === "gone" ? [] : as ? { ...each, read: true } : each;
  }) }),
});
