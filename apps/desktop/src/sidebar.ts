import type { Sidebar, Theme } from "./app/calls";
import { follow, type Following } from "./follow";
import type { Word } from "./links/moves";

/**
 * All that the app and the interface say to each other: about the sidebar, which theme the person has chosen, the colour of the artifact on the screen, and in the library on this computer what is on a server. These lines run in the interface's own frame, are the same for every page and server,
 * and need no preload script. An uploaded page has a frame of its own and another origin, so it can neither send the event nor set the marks.
 * `reslope:theme` is THEME_KEY of the interface. The page's own mark also changes with the system, so only the two together say that it was a choice.
 * The interface writes the colour that an artifact reports into `theme-color`, as it is for a browser on a phone.
 */
export const scripts = {
  read: `{
    const { sidebar, theme } = document.documentElement.dataset;
    [sidebar, theme === localStorage.getItem("reslope:theme") ? theme : "system", document.querySelector("meta[name=theme-color]")?.content].join();
  }`,
  // Not Electron's event for the colour, which says nothing when "#ffffff" becomes "rgb(255, 255, 255)".
  change: `new Promise(done => {
    const observer = new MutationObserver(() => { observer.disconnect(); done(); }), color = document.querySelector("meta[name=theme-color]");
    observer.observe(document.documentElement, { attributeFilter: ["data-sidebar", "data-theme"] });
    if (color) observer.observe(color, { attributeFilter: ["content"] });
  })`,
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

export interface PageSidebar extends Following {
  /** Null if the page has no sidebar or does not answer. */
  state(): Sidebar;
  /** The last that the page has said. Undefined before that. A choice that looks the same as the system does not change the page, so only `look` finds it. */
  theme(): Theme | undefined;
  /** The background of the artifact on the page as `#rrggbb`. Undefined if it is not known. */
  color(): string | undefined;
  toggle(): Promise<void>;
}

/** A colour that was read from an artifact comes in this form. The interface's own ones, and the white of older servers for one that they do not know, are written with `#`. */
function readColor(text: string) {
  const parts = /^rgb\((\d{1,3}), (\d{1,3}), (\d{1,3})\)$/.exec(text)?.slice(1).map(Number);
  return parts?.every(part => part < 256) ? "#" + parts.map(part => part.toString(16).padStart(2, "0")).join("") : undefined;
}

/** Knows whether the sidebar of one server's page is open, its theme and the colour of its artifact. `run` runs one of the scripts in the page, and `changed` hears of each new state. */
export function createSidebar(run: (script: string) => Promise<unknown>, changed: () => void, options?: { patience?: number; rest?: number }): PageSidebar {
  let state: Sidebar = null, theme: Theme | undefined, color: string | undefined;
  // The button is off while the page does not answer.
  const following = follow(run, scripts, (_what, answer) => {
    const [side, look, ...shade] = typeof answer === "string" ? answer.split(",") : [];
    const next = side === "open" || side === "closed" ? side : null, nextTheme = look === "light" || look === "dark" || look === "system" ? look : theme, nextColor = readColor(shade.join());
    if (next === state && nextTheme === theme && nextColor === color) return;
    [state, theme, color] = [next, nextTheme, nextColor];
    changed();
  }, options);

  return {
    ...following,
    state: () => state,
    theme: () => theme,
    color: () => color,
    async toggle() { if (state) await following.act(scripts.toggle); },
  };
}
