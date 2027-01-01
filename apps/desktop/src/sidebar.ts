import { instanceLook, type InstanceLook } from "@reslope/client";
import type { Sidebar, Theme } from "./app/calls";
import { follow, type Following } from "./follow";
import type { Word } from "./links/moves";

/** Waits until what is new in the page is on the screen. The second frame begins when the first is drawn, and showing it takes about two more. A window that nobody sees draws nothing. */
const drawn = "new Promise(done => { requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 35))); setTimeout(done, 200); })";

/** Waits only until the page has given its next picture away. */
const given = "new Promise(done => { requestAnimationFrame(() => setTimeout(done)); setTimeout(done, 200); })";

/**
 * All that the app and the interface say to each other: about the sidebar, which theme the person has chosen, the colour of the artifact on the screen, and in the library on this computer what is on a server. These lines run in the interface's own frame, are the same for every page and server,
 * and need no preload script. An uploaded page has a frame of its own and another origin, so it can neither send the event nor set the marks.
 * `reslope:theme` is THEME_KEY of the interface. The page's own mark also changes with the system, so only the two together say that it was a choice.
 * The interface writes the colour that an artifact reports into `theme-color`, as it is for a browser on a phone.
 */
export const scripts = {
  // The third part says what the page shows: nothing yet, a page of the library, which has the sidebar, or any other one.
  read: `{
    const { sidebar, theme, look } = document.documentElement.dataset, app = document.getElementById("app"), shell = app?.querySelector(".app-shell");
    [sidebar, theme === localStorage.getItem("reslope:theme") ? theme : "system",
      shell ? ["library", shell.dataset.drawer && "drawer", document.querySelector("dialog:modal") && "dialog"].filter(Boolean).join(" ") : app?.querySelector(":scope > :not(.ds-waiting)") ? "page" : "",
      document.querySelector("meta[name=theme-color]")?.content].join() + "|" + (look ?? "");
  }`,
  // Not Electron's event for the colour, which says nothing when "#ffffff" becomes "rgb(255, 255, 255)".
  // Nothing tells of a dialog that goes without being closed, so all of the page is watched while there is one.
  change: `new Promise(done => {
    const over = () => { observer.disconnect(); removeEventListener("toggle", over, true); done(); };
    const observer = new MutationObserver(over), color = document.querySelector("meta[name=theme-color]"), app = document.getElementById("app");
    observer.observe(document.documentElement, { attributeFilter: ["data-sidebar", "data-theme", "data-look"] });
    if (color) observer.observe(color, { attributeFilter: ["content"] });
    if (app) observer.observe(app, { childList: true, subtree: !!document.querySelector("dialog:modal") });
    addEventListener("toggle", over, true);
  })`,
  // A field that has the focus loses it, as with a button in the page. Else Escape and the next keys would still be for the field.
  // On macOS a field of the sidebar gets the focus back when the sidebar comes again, unless something else has it by then.
  // The answer is how the sidebar is then, once the page has drawn it. On macOS the strip draws its part right after the page: see stage.ts.
  toggle: `{
    const field = document.activeElement, root = document.documentElement, before = root.dataset.sidebar, mac = root.dataset.window === "mac";
    if (mac && before === "open") window.reslopeField = field?.closest("#feed-filters") && field.matches("input, textarea") ? field : null;
    if (field?.matches("input, textarea, select, [contenteditable]") && !field.closest("dialog, [role=dialog]")) field.blur();
    void dispatchEvent(new Event("reslope:toggle-sidebar"));
    new Promise(done => {
      const observer = new MutationObserver(() => { observer.disconnect(); done(); });
      observer.observe(root, { attributeFilter: ["data-sidebar"] });
      if (root.dataset.sidebar !== before) done();
      setTimeout(done, 500);
    }).then(() => mac ? ${given} : ${drawn}).then(() => {
      if (mac && root.dataset.sidebar === "open" && document.activeElement === document.body) window.reslopeField?.focus({ preventScroll: true });
      return root.dataset.sidebar;
    });
  }`,
  /** Where the window has put the page, for the rules in base.css of apps/web. Until the right place is there, a page stays invisible. */
  stand: (place: "top" | "below", zoom: number) => `{
    document.documentElement.dataset.place = ${JSON.stringify(place)};
    document.documentElement.style.setProperty("--window-zoom", ${JSON.stringify(String(zoom))});
    ${drawn};
  }`,
  /** Whether the sidebar lies over the page, as it does in a narrow window. */
  narrow: `getComputedStyle(document.getElementById("feed-filters")).position === "fixed"`,
  // Two times JSON, so that no name in it can be anything but text.
  // With `here`, the name of this computer, it is for the page of a server. Null takes the words back.
  moves: (words: Record<string, Word> | null, here = "") => `{
    [window.reslopeMoves, window.reslopeHere] = JSON.parse(${JSON.stringify(JSON.stringify([words, here]))});
    void dispatchEvent(new Event("reslope:moves"));
  }`,
};

/** What a page shows. Nothing at first, and "library" is a page with the sidebar. */
export type Kind = "" | "library" | "page";

export interface PageSidebar extends Following {
  /** Null if the page has no sidebar or does not answer. */
  state(): Sidebar;
  /** The last that the page has said. Undefined before that. A choice that looks the same as the system does not change the page, so only `look` finds it. */
  theme(): Theme | undefined;
  /** Missing while the server has not answered. An empty object restores defaults. */
  lookOfServer(): InstanceLook | undefined;
  /** The background of the artifact on the page as `#rrggbb`. Undefined if it is not known. */
  color(): string | undefined;
  kind(): Kind;
  /** The sidebar lies open over the page, in a narrow window. */
  drawer(): boolean;
  /** A dialog of the page has the window for itself. */
  dialog(): boolean;
  /** Whether it would come over the page, as it does in a narrow window. */
  narrow(): Promise<boolean>;
  /** Resolves when the page has drawn it. */
  toggle(): Promise<void>;
}

/** A colour that was read from an artifact comes in this form. The interface's own ones, and the white of older servers for one that they do not know, are written with `#`. */
function readColor(text: string) {
  const parts = /^rgb\((\d{1,3}), (\d{1,3}), (\d{1,3})\)$/.exec(text)?.slice(1).map(Number);
  return parts?.every(part => part < 256) ? "#" + parts.map(part => part.toString(16).padStart(2, "0")).join("") : undefined;
}

/** Knows whether the sidebar of one server's page is open, its theme and the colour of its artifact. `run` runs one of the scripts in the page, and `changed` hears of each new state. */
export function createSidebar(run: (script: string) => Promise<unknown>, changed: () => void, options: { patience?: number; rest?: number } = { rest: 100 }): PageSidebar {
  let state: Sidebar = null, theme: Theme | undefined, color: string | undefined, kind: Kind = "", drawer = false, dialog = false;
  let lastLook = "", serverLook: InstanceLook | undefined;
  let unknown: ReturnType<typeof setTimeout> | undefined;
  // The button is off while the page does not answer.
  const following = follow(run, scripts, (what, answer) => {
    const [fields, value = ""] = typeof answer === "string" ? answer.split("|") : [];
    const [side, look, shows = "", ...shade] = fields?.split(",") ?? [];
    const changedLook = value !== lastLook;
    if (changedLook) {
      lastLook = value;
      try { serverLook = value ? instanceLook(JSON.parse(value)) : undefined; } catch { serverLook = undefined; }
    }
    const next = side === "open" || side === "closed" ? side : null, nextTheme = look === "light" || look === "dark" || look === "system" ? look : theme, nextColor = readColor(shade.join());
    const words = shows.split(" "), [first] = words, before = [kind, drawer, dialog].join();
    // A page that is late still shows what it did.
    if (what !== "late") [kind, drawer, dialog] = [first === "library" || first === "page" ? first : "", words.includes("drawer"), words.includes("dialog")];
    if (kind || what === "gone") {
      clearTimeout(unknown);
      unknown = undefined;
    // A page that never shows anything must not keep the app's own waiting screen for ever.
    } else unknown ??= setTimeout(() => {
      if (kind) return;
      kind = "page";
      changed();
    }, 5000);
    if (!changedLook && next === state && nextTheme === theme && nextColor === color && before === [kind, drawer, dialog].join()) return;
    [state, theme, color] = [next, nextTheme, nextColor];
    changed();
  }, options);

  return {
    ...following,
    state: () => state,
    theme: () => theme,
    lookOfServer: () => serverLook,
    color: () => color,
    kind: () => kind,
    drawer: () => drawer,
    dialog: () => dialog,
    async narrow() {
      let narrow = false;
      await following.act(scripts.narrow, answer => { narrow = answer === true; });
      return narrow;
    },
    async toggle() {
      if (!state) return;
      await following.act(scripts.toggle, next => {
        if (next === state || next !== "open" && next !== "closed") return;
        state = next;
        changed();
      });
    },
  };
}
