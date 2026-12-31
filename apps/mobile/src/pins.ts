import { z } from "zod";
import type { Artifact, Folder, Library } from "@/data";
import { jsonFile } from "@/files";
import { createFilterPins } from "@/filters";
import type { Changes } from "@/screens/feed";

/** What the person wants with one artifact, from the tap on. */
interface Wish {
  artifact: Artifact;
  pinned: boolean;
  /** What the server has confirmed last, and how often it has confirmed something. */
  confirmed?: boolean;
  times: number;
  running: boolean;
}

/** The pins that the person changed since the app started, for all lists of one account: each shows them at once, and as
    they were if the server does not agree. */
export function createPins() {
  const wishes = new Map<string, Wish>(), listeners = new Set<() => void>();
  let failed: Pick<Wish, "artifact" | "pinned"> | undefined;
  const show = () => { for (const listener of listeners) listener(); };
  return {
    wishes: () => [...wishes.values()],
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    /** The last change that the server did not make, once: the page on top says it, also if the person made it on another one. */
    takeFailed() {
      const last = failed;
      failed = undefined;
      return last;
    },
    /** One request at a time for each artifact, so that the last tap is what the server gets last. */
    async set(artifact: Artifact, pinned: boolean, send: (pinned: boolean) => Promise<boolean>) {
      const { slug } = artifact, wish = wishes.get(slug) ?? { artifact, pinned, times: 0, running: false };
      wish.pinned = pinned;
      // The newest one is first on the shelf.
      wishes.delete(slug);
      wishes.set(slug, wish);
      const { running } = wish;
      // From here on it counts in every list, also in one that had it already.
      wish.running = true;
      show();
      if (running) return;
      let asked: boolean, done: boolean;
      // The first one always goes out: what was confirmed before can have changed in the browser.
      do {
        asked = wish.pinned;
        done = await send(asked);
        if (done) Object.assign(wish, { confirmed: asked, times: wish.times + 1 });
      } while (done && wish.pinned !== asked);
      wish.running = false;
      if (done) return show();
      failed = { artifact, pinned: asked };
      if (wish.confirmed === undefined) wishes.delete(slug);
      else wish.pinned = wish.confirmed;
      show();
    },
  };
}

export type Pins = ReturnType<typeof createPins>;

const all = new Map<string, Pins>();

/** The ones of an account. Never keep them under anything else: two accounts on one server have different pins. */
export function pinsOf(id: string) {
  const pins = all.get(id) ?? createPins();
  all.set(id, pins);
  return pins;
}

const shortcuts = (id: string) => jsonFile(`collections-${id}.json`);
const saved = z.array(z.object({ id: z.string().min(1), name: z.string(), count: z.int().nonnegative() }));

/** The server syncs artifact pins. Collection pins are a preference of this device, separate for each account. */
export function collectionPins({ id }: Library, next?: Folder[]): Folder[] {
  const file = shortcuts(id);
  try {
    if (!next) return saved.parse(JSON.parse(file.read() ?? "[]"));
    if (next.length) file.write(JSON.stringify(next));
    else file.remove();
  } catch { /* When storage is full the selection lasts until the library closes. */ }
  return next ?? [];
}

export const filterPins = createFilterPins(id => jsonFile(`filters-${id}.json`));

export const dropPins = (id: string) => { all.delete(id); shortcuts(id).remove(); filterPins.drop(id); };

/** The changed pins for one list. With a `shelf` the pinned ones stand there. The server names those in its list too, so one
    that leaves the shelf is in the list again by itself, at its own place. */
export function changesFor({ wishes, subscribe }: Pins, shelf: boolean): Changes<Artifact> {
  /** What this list's answer has in it already, with how often the server had confirmed it by then. */
  const known = new Map<Wish, number>();
  return {
    subscribe,
    asking() {
      const done = wishes().map(wish => [wish, wish.times] as const);
      return () => { for (const [wish, times] of done) known.set(wish, times); };
    },
    apply(pinned, items) {
      const open = wishes().filter(wish => wish.running || known.get(wish) !== wish.times);
      const now = new Map(open.map(wish => [wish.artifact.slug, wish.pinned]));
      const change = (all: Artifact[]) => all.map(each => (now.get(each.slug) ?? each.pinned) === each.pinned ? each : { ...each, pinned: !each.pinned });
      if (!shelf) return { pinned, items: change(items) };
      const there = new Set(pinned.map(({ slug }) => slug)), latest = new Map(items.map(each => [each.slug, each]));
      const added = open.filter(wish => wish.pinned && !there.has(wish.artifact.slug)).map(({ artifact }) => latest.get(artifact.slug) ?? artifact);
      return { pinned: change([...added.reverse(), ...pinned]).filter(({ slug }) => now.get(slug) !== false), items: change(items) };
    },
  };
}
