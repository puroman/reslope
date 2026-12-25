import type { Artifact } from "@/data";
import type { Changes } from "@/screens/feed";

/** What the person wants with one artifact, from the tap on. */
interface Wish {
  artifact: Artifact;
  pinned: boolean;
  /** What the server has confirmed. */
  confirmed?: boolean;
  running: boolean;
}

/** The pins that the person changed since the app started, for all lists of one account: each shows them at once, and as
    they were if the server does not agree. */
export function createPins() {
  const wishes = new Map<string, Wish>(), listeners = new Set<() => void>();
  const show = () => { for (const listener of listeners) listener(); };
  return {
    wishes: () => [...wishes.values()],
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    /** False if the server did not do it. One request at a time for each artifact, so that the last tap is what the server gets last. */
    async set(artifact: Artifact, pinned: boolean, send: (pinned: boolean) => Promise<boolean>) {
      const { slug } = artifact, wish = wishes.get(slug) ?? { artifact, pinned, running: false };
      wish.pinned = pinned;
      // The newest one is first on the shelf.
      wishes.delete(slug);
      wishes.set(slug, wish);
      const { running } = wish;
      // From here on it counts in every list, also in one that had it already.
      wish.running = true;
      show();
      if (running) return true;
      let done = true;
      while (done && wish.pinned !== wish.confirmed) {
        const asked = wish.pinned;
        done = await send(asked);
        if (done) wish.confirmed = asked;
      }
      wish.running = false;
      if (done) return true;
      if (wish.confirmed === undefined) wishes.delete(slug);
      else wish.pinned = wish.confirmed;
      show();
      return false;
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

export const dropPins = (id: string) => { all.delete(id); };

/** The changed pins for one list. With a `shelf` the pinned ones stand there. The server names those in its list too, so one
    that leaves the shelf is in the list again by itself, at its own place. */
export function changesFor({ wishes, subscribe }: Pins, shelf: boolean): Changes<Artifact> {
  /** What this list's answer has in it already, with what the server had confirmed by then. */
  const known = new Map<Wish, boolean | undefined>();
  return {
    subscribe,
    asking() {
      const done = wishes().map(wish => [wish, wish.confirmed] as const);
      return () => { for (const [wish, confirmed] of done) known.set(wish, confirmed); };
    },
    apply(pinned, items) {
      const open = wishes().filter(wish => wish.running || !known.has(wish) || known.get(wish) !== wish.confirmed);
      const now = new Map(open.map(wish => [wish.artifact.slug, wish.pinned]));
      const change = (all: Artifact[]) => all.map(each => (now.get(each.slug) ?? each.pinned) === each.pinned ? each : { ...each, pinned: !each.pinned });
      if (!shelf) return { pinned, items: change(items) };
      const there = new Set(pinned.map(({ slug }) => slug)), latest = new Map(items.map(each => [each.slug, each]));
      const added = open.filter(wish => wish.pinned && !there.has(wish.artifact.slug)).map(({ artifact }) => latest.get(artifact.slug) ?? artifact);
      return { pinned: change([...added.reverse(), ...pinned]).filter(({ slug }) => now.get(slug) !== false), items: change(items) };
    },
  };
}
