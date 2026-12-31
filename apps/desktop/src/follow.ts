export interface Following {
  /** A page has loaded, or the page is gone. */
  page(there: boolean): void;
  /** Whether this page is the one on the screen. Nobody asks the others. */
  watch(on: boolean): void;
  /** Asks again. */
  look(): void;
  /** Runs another script in the page on the screen. True once it has run, and `got` gets its answer. If that takes too long, the page counts as late until it does. */
  act(script: string, got?: (answer: unknown) => void): Promise<boolean>;
}

/**
 * Asks a page how something is now, and again after each change. `run` runs one of the two scripts in the page. `heard` gets each answer, "late" if the page
 * does not answer in time, which an answer can still follow, and "gone" when there is no page any more.
 */
export function follow(run: (script: string) => Promise<unknown>, { read, change }: { read: string; change: string }, heard: (what: "answer" | "late" | "gone", answer?: unknown) => void, { patience = 2000, rest = 200 } = {}): Following {
  let there = false, watched = false;
  /** Goes up when an answer that is still on its way must not count any more. */
  let turn = 0;
  /** The one question that waits in the page for the next change. It stays there while another server is on the screen. */
  let waiting: Promise<unknown> | undefined;

  async function ask(script: string, isLate = () => {}) {
    const mine = turn, timer = setTimeout(() => {
      if (mine !== turn) return;
      isLate();
      heard("late");
    }, patience);
    try { return await run(script); } finally { clearTimeout(timer); }
  }
  function nextChange() {
    if (waiting) return waiting;
    const question = run(change);
    const over = () => { if (waiting === question) waiting = undefined; };
    question.then(over, over);
    return waiting = question;
  }
  async function go() {
    const mine = ++turn;
    try {
      while (true) {
        const pause = new Promise(done => setTimeout(done, rest));
        // First, so that no change is missed between the two.
        const next = nextChange();
        const answer = await ask(read);
        if (mine !== turn) return;
        heard("answer", answer);
        await next;
        // However often a page answers, it is asked only a few times a second.
        await pause;
        if (mine !== turn) return;
      }
    } catch { if (mine === turn) heard("late"); }
  }
  function update() {
    if (there && watched) void go();
    else turn++;
  }

  return {
    page(now) {
      if (!now) waiting = undefined;
      there = now;
      update();
      if (!now) heard("gone");
    },
    watch(on) {
      if (on === watched) return;
      watched = on;
      update();
    },
    look() { if (there && watched) void go(); },
    async act(script, got) {
      if (!there || !watched) return false;
      const mine = turn;
      let late = false;
      try {
        const answer = await ask(script, () => { late = true; });
        got?.(answer);
      } catch { return false; }
      if (late && mine === turn) void go();
      return true;
    },
  };
}
