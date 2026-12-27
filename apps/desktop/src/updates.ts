/** Whether the app looks for new versions by itself, before the person has said anything about it. */
export const looksByItself = true;

/** What the app knows about the newest version. `found` is one that the person has to install, and `ready` one that waits for a restart. */
export type Updates = { on: boolean; version: string } & (
  | { is: "unknown" | "looking" }
  | { is: "newest" | "silent"; at: number }
  | { is: "loading" | "failed" | "ready" | "found"; next: string });

const day = 86_400_000, numbers = /^\d+\.\d+\.\d+$/;

/** The newest version in the file that package/release.mjs writes. */
function newestIn(list: unknown) {
  const version = (list as { currentRelease?: unknown } | null)?.currentRelease;
  if (typeof version !== "string" || !numbers.test(version)) throw new Error("This is no list of versions");
  return version;
}
function isLater(one: string, other: string) {
  const [a, b] = [one, other].map(version => version.split(".").map(Number)), at = a.findIndex((number, index) => number !== b[index]);
  return at >= 0 && a[at] > b[at];
}

interface Options {
  version: string;
  on: boolean;
  /** Saves the choice for the next start. */
  keep(on: boolean): Promise<void>;
  /** Gets the list of versions. */
  ask(): Promise<unknown>;
  /** Downloads the newest version, so that it is there after a restart. Without it, the person does that. */
  load?(): Promise<void>;
  changed(): void;
  now?(): number;
}

/** Looks for a newer version at the start and once a day if the person wants that, and whenever they ask for it. */
export function createUpdates({ version, on, keep, ask, load, changed, now = Date.now }: Options) {
  let state: Updates = { on, version, is: "unknown" }, failed = "", kept: Promise<void> = Promise.resolve();
  function become(next: Updates) {
    state = next;
    changed();
  }

  async function look(byItself = false) {
    if (["looking", "loading", "ready"].includes(state.is)) return;
    become({ on, version, is: "looking" });
    let next: string;
    try { next = newestIn(await ask()); } catch { return become({ on, version, is: "silent", at: now() }); }
    // One that was taken back is no update.
    if (!isLater(next, version)) return become({ on, version, is: "newest", at: now() });
    if (!load) return become({ on, version, is: "found", next });
    // It would most likely fail again, and every day. The person or the next start can try it once more.
    if (byItself && next === failed) return become({ on, version, is: "failed", next });
    become({ on, version, is: "loading", next });
    const loaded = await load().then(() => true, () => false);
    if (!loaded) failed = next;
    become({ on, version, is: loaded ? "ready" : "failed", next });
  }
  const lookIfWanted = () => { if (on) void look(true); };

  return {
    state: () => state,
    look: () => look(),
    /** Saves it before anybody sees it, because the app can quit right after. If it cannot be saved, it counts until then. */
    turn: (next: boolean) => kept = kept.then(() => keep(next)).catch(() => {}).then(() => {
      on = next;
      become({ ...state, on });
      lookIfWanted();
    }),
    start() {
      lookIfWanted();
      setInterval(lookIfWanted, day).unref();
    },
  };
}
