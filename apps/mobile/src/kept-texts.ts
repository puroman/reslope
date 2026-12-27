import { jsonFile } from "@/files";

/** Texts that an account keeps on this phone: one file for each account, which the phone's backup can hold. Only the last `most` stay, each for
    `age` after its last change. */
export function keptTexts(name: string, most: number, age: number) {
  type Entry = [key: string, kept: { at: number; text: string }];
  const file = (id: string) => jsonFile(`${name}-${id}.json`);
  /** Accounts that are leaving or gone. A late text can still come. */
  const gone = new Set<string>();

  /** The last one that changed comes last. Throws if the phone cannot read its file now: whoever writes would lose the others then. */
  function entries(id: string): Entry[] {
    const json = file(id).read();
    let all: unknown = null;
    try { all = JSON.parse(json ?? "null"); } catch { /* It is broken, so it starts again. */ }
    const fits = (entry: [string, unknown]): entry is Entry => {
      const { at, text } = (entry[1] ?? {}) as Partial<Record<"at" | "text", unknown>>;
      return typeof at === "number" && Date.now() - at < age && typeof text === "string";
    };
    return Object.entries(all ?? {}).filter(fits);
  }

  return {
    get: (id: string, key: string) => entries(id).find(([name]) => name === key)?.[1].text ?? null,
    /** Without a text it goes. */
    set(id: string, key: string, text?: string) {
      if (gone.has(id)) return;
      const others = entries(id).filter(([name]) => name !== key), next: Entry[] = text === undefined ? others : [...others, [key, { at: Date.now(), text }]];
      file(id).write(JSON.stringify(Object.fromEntries(next.slice(-most))));
    },
    /** Nothing of an account stays when it leaves the phone. */
    drop(id: string) {
      gone.add(id);
      file(id).remove();
    },
    /** The account could not leave after all. */
    allow(id: string) { gone.delete(id); },
  };
}
