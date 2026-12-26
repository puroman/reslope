import { storedDrafts } from "@reslope/ui/comments/core/stored-drafts";
import type { Library } from "@/data";
import { jsonFile } from "@/files";

// Comments that were not sent yet: one file for each account, in it one entry for each person and artifact. What an entry says is
// for `storedDrafts`, as in a browser. The phone's backup can hold it.
const most = 32, week = 7 * 24 * 60 * 60 * 1000;
const file = (id: string) => jsonFile(`drafts-${id}.json`);
/** Accounts that are leaving or gone. A late save can still come. */
const gone = new Set<string>();

type Entry = [key: string, kept: { at: number; text: string }];

/** The last one that changed comes last. Throws if the phone cannot read its file now: whoever writes would lose the others then. */
function entries(id: string): Entry[] {
  const json = file(id).read();
  let all: unknown = null;
  try { all = JSON.parse(json ?? "null"); } catch { /* It is broken, so it starts again. */ }
  const fits = (entry: [string, unknown]): entry is Entry => {
    const { at, text } = (entry[1] ?? {}) as Partial<Record<"at" | "text", unknown>>;
    return typeof at === "number" && Date.now() - at < week && typeof text === "string";
  };
  return Object.entries(all ?? {}).filter(fits);
}

const storage = (id: string) => ({
  getItem: (key: string) => entries(id).find(([name]) => name === key)?.[1].text ?? null,
  setItem(key: string, text: string) {
    if (gone.has(id)) return;
    const others = entries(id).filter(([name]) => name !== key), next: Entry[] = text === "{}" ? others : [...others, [key, { at: Date.now(), text }]];
    file(id).write(JSON.stringify(Object.fromEntries(next.slice(-most))));
  },
});

/** What this person has begun to write under an artifact. `userId` and `siteId` are what the server calls them. */
export const draftsOf = ({ id }: Pick<Library, "id">, userId: string, siteId: string) => storedDrafts(() => storage(id), userId, siteId, Date.now);

/** Nothing of an account stays when it leaves the phone. */
export function dropDrafts(id: string) {
  gone.add(id);
  file(id).remove();
}

/** The account could not leave after all. */
export function allowDrafts(id: string) {
  gone.delete(id);
}
