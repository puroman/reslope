import type { Sidebar, Theme } from "./app/calls";
import type { Word } from "./links/moves";

/**
 * All that the app and the interface say to each other: about the sidebar, which theme the person has chosen, and in the library on this computer what is on a server. These lines run in the interface's own frame, are the same for every page and server,
 * and need no preload script. An uploaded page has a frame of its own and another origin, so it can neither send the event nor set the marks.
 * `reslope:theme` is THEME_KEY of the interface. The page's own mark also changes with the system, so only the two together say that it was a choice.
 */
export const scripts = {
  read: `{
    const { sidebar, theme } = document.documentElement.dataset;
    [sidebar, theme === localStorage.getItem("reslope:theme") ? theme : "system"].join();
  }`,
  change: `new Promise(done => new MutationObserver((_changes, observer) => { observer.disconnect(); done(); }).observe(document.documentElement, { attributeFilter: ["data-sidebar", "data-theme"] }))`,
  // A field that has the focus loses it, as with a button in the page. Else Escape and the next keys would still be for the field.
  toggle: `{
    const field = document.activeElement;
    if (field?.matches("input, textarea, select, [contenteditable]") && !field.closest("dialog, [role=dialog]")) field.blur();
    void dispatchEvent(new Event("reslope:toggle-sidebar"));
  }`,
  // Two times JSON, so that no name in it can be anything but text.
  // With `here`, the name of this computer, it is for the page of a server. Null takes the words back.
  moves: (words: Record<string, Word> | null, here = "") => `{
    [window.reslopeMoves, window.reslopeHere] = JSON.parse(${JSON.stringify(JSON.stringify([words, here]))});
    void dispatchEvent(new Event("reslope:moves"));
  }`,
};

export interface PageSidebar {
  /** Null if the page has no sidebar or does not answer. */
  state(): Sidebar;
  /** The last that the page has said. Undefined before that. */
  theme(): Theme | undefined;
  /** A page has loaded, or the page is gone. */
  page(there: boolean): void;
  /** Whether this page is the one on the screen. Nobody asks the others. */
  watch(on: boolean): void;
  /** Asks again. A choice that looks the same as the system does not change the page. */
  look(): void;
  toggle(): Promise<void>;
}

/** Knows whether the sidebar of one server's page is open, and its theme. `run` runs one of the scripts in the page, and `changed` hears of each new state. */
export function createSidebar(run: (script: string) => Promise<unknown>, changed: () => void, { patience = 2000, rest = 200 } = {}): PageSidebar {
  let state: Sidebar = null, theme: Theme | undefined, there = false, watched = false;
  /** Goes up when an answer that is still on its way must not count any more. */
  let turn = 0;
  /** The one question that waits in the page for the next change. It stays there while another server is on the screen. */
  let waiting: Promise<unknown> | undefined;
  const set = (next: Sidebar, look = theme) => {
    if (next === state && look === theme) return;
    state = next;
    theme = look;
    changed();
  };

  /** The button is off while the page does not answer. */
  async function ask(script: string) {
    const mine = turn, late = setTimeout(() => { if (mine === turn) set(null); }, patience);
    try { return await run(script); } finally { clearTimeout(late); }
  }
  function nextChange() {
    if (waiting) return waiting;
    const question = run(scripts.change);
    const over = () => { if (waiting === question) waiting = undefined; };
    question.then(over, over);
    return waiting = question;
  }

  async function follow() {
    const mine = ++turn;
    try {
      while (true) {
        const pause = new Promise(done => setTimeout(done, rest));
        // First, so that no change is missed between the two.
        const change = nextChange();
        const answer = await ask(scripts.read);
        if (mine !== turn) return;
        const [side, look] = typeof answer === "string" ? answer.split(",") : [];
        set(side === "open" || side === "closed" ? side : null, look === "light" || look === "dark" || look === "system" ? look : theme);
        await change;
        // However often a page answers, it is asked only a few times a second.
        await pause;
        if (mine !== turn) return;
      }
    } catch { if (mine === turn) set(null); }
  }
  function update(on: boolean) {
    if (on) void follow();
    else turn++;
  }

  return {
    state: () => state,
    theme: () => theme,
    page(now) {
      if (!now) waiting = undefined;
      there = now;
      update(there && watched);
      if (!now) set(null);
    },
    watch(on) {
      if (on === watched) return;
      watched = on;
      update(there && watched);
    },
    look: () => update(there && watched),
    async toggle() {
      if (!state || !watched) return;
      const mine = turn;
      try { await ask(scripts.toggle); } catch { return; }
      // It answered after all.
      if (mine === turn && !state) void follow();
    },
  };
}
