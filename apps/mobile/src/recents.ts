import type { Artifact, Library, Recents } from "@/data";
import { jsonFile } from "@/files";

const most = 3;
const kept = new Map<string, Recents>();
/** Accounts that are leaving or gone. The person can still open something, or an answer can come late. */
const gone = new Set<string>();
const file = (id: string) => jsonFile(`recent-${id}.json`);

/** Authored facts belong to the version-checked library only. */
function forHistory(item: Artifact) {
  const copy = { ...item };
  delete copy.jacket;
  delete copy.illustrated;
  return copy;
}

/** What the file has, as far as it is what this app wrote. */
function check(value: Partial<Record<keyof Recents, unknown>> | null): Recents {
  const list = (all: unknown): unknown[] => Array.isArray(all) ? all.slice(0, most) : [];
  const fits = (each: unknown): each is Artifact => {
    const { slug, title, kind, updatedAt, author, page, cover } = (each ?? {}) as Record<keyof Artifact, unknown>;
    return typeof slug === "string" && /^[\w-]{1,100}$/.test(slug) && typeof title === "string" && ["single", "folder", "document"].includes(kind as string)
      && Number.isFinite(updatedAt) && ["string", "undefined"].includes(typeof author) && typeof page === "string" && /^\/s\/[\w-]+(\?version=[\w.%-]+)?$/.test(page)
      && (cover === undefined || typeof cover === "string" && /^[\w.-]{1,150}$/.test(cover));
  };
  return { opened: list(value?.opened).filter(fits).map(forHistory), words: list(value?.words).filter(word => typeof word === "string") };
}

/** What this person opened and searched for last, the newest first. Never keep it under anything else than the account. */
export function recentsOf({ id }: Pick<Library, "id">) {
  let recents = kept.get(id);
  if (!recents) {
    let value = null;
    try { value = JSON.parse(file(id).read() ?? "null"); } catch { /* It cannot be read, so it starts again. */ }
    kept.set(id, recents = check(value));
  }
  return recents;
}

function change({ id }: Library, next: Partial<Recents>) {
  if (gone.has(id)) return;
  const recents = { ...recentsOf({ id }), ...next };
  kept.set(id, recents);
  // A phone without space knows it until the app is closed.
  try { file(id).write(JSON.stringify(recents)); } catch { /* Nobody misses it enough to be told. */ }
}

export const rememberOpened = (library: Library, artifact: Artifact) =>
  change(library, { opened: [forHistory(artifact), ...recentsOf(library).opened.filter(({ slug }) => slug !== artifact.slug)].slice(0, most) });

export const rememberWord = (library: Library, word: string) =>
  change(library, { words: [word, ...recentsOf(library).words.filter(each => each.toLowerCase() !== word.toLowerCase())].slice(0, most) });

/** The server has just said more about some artifacts: a new title, picture or pin. */
export function renewOpened(library: Library, latest: Artifact[]) {
  const { opened } = recentsOf(library), next = opened.map(each => latest.find(({ slug }) => slug === each.slug) ?? each).map(forHistory);
  if (JSON.stringify(next) !== JSON.stringify(opened)) change(library, { opened: next });
}

/** Only the pin: the card that the person changed can be older than the artifact here. */
export const renewPin = (library: Library, slug: string, pinned: boolean) =>
  renewOpened(library, recentsOf(library).opened.filter(each => each.slug === slug).map(each => ({ ...each, pinned })));

/** Nothing of an account stays when it leaves the phone. */
export function dropRecents(id: string) {
  gone.add(id);
  file(id).remove();
  kept.delete(id);
}

/** The account could not leave after all. */
export function allowRecents(id: string) {
  gone.delete(id);
}
