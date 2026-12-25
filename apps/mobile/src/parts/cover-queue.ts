interface Wanted { slug: string; load: (signal: AbortSignal) => Promise<void>; seen: boolean; stop?: AbortController }

/** Loads the pictures of a page, a few at a time: first those on the screen, then those that come next. */
export function coverQueue(slots = 4) {
  const wanted = new Set<Wanted>(), shown = new Map<string, readonly string[]>();
  const visible = ({ slug }: Wanted) => [...shown.values()].some(slugs => slugs.includes(slug));

  function start(job: Wanted) {
    const stop = job.stop = new AbortController();
    void job.load(stop.signal).finally(() => {
      if (job.stop !== stop) return;
      wanted.delete(job);
      fill();
    });
  }

  function fill() {
    const all = [...wanted], waiting = all.filter(({ stop }) => !stop);
    // A card that was on the screen and left it waits until it is back.
    const next = [...waiting.filter(visible), ...waiting.filter(job => !visible(job) && !job.seen)];
    next.slice(0, Math.max(0, slots - (all.length - waiting.length))).forEach(start);
  }

  function end(job: Wanted) {
    job.stop?.abort();
    job.stop = undefined;
  }

  return {
    /** Returns what gives it up. */
    want(slug: string, load: Wanted["load"]) {
      const job: Wanted = { slug, load, seen: false };
      wanted.add(job);
      job.seen = visible(job);
      fill();
      return () => {
        end(job);
        wanted.delete(job);
        fill();
      };
    },
    /** What is on the screen now, for each list of the page. */
    look(list: string, slugs: readonly string[]) {
      shown.set(list, slugs);
      for (const job of wanted) {
        if (visible(job)) job.seen = true;
        else if (job.seen) end(job);
      }
      fill();
    },
  };
}

export type CoverQueue = ReturnType<typeof coverQueue>;
