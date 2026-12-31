import type { InPanel } from "../reader-bar";

/** `Reader` in apps/desktop/src/app/calls.ts is the other end. What the app's top panel draws for an open artifact. Besides the name, codes and numbers only: the panel has its own words, so no page can write there. */
interface ReaderState {
  /** The name of the artifact, at most 200 characters. */
  title?: string;
  /** Null for a person who has no comments here. `open` is null until they are counted, and only when `ready` does a press on the button do something. */
  comments: { open: number | null; unread: number; ready: boolean } | null;
  share: boolean;
  /** The menu has something in it. */
  more: boolean;
  word: InPanel["word"];
  /** With a dialog open, the page takes only the way back. */
  open: "comments" | InPanel["open"];
  /** The place of the menu along the panel's edge, in pixels of the page. While it closes, `gone` is when the last of it goes, as `Date.now()` counts, so that the panel's part above it can go in the same frame. */
  tab: { left: number; width: number; gone?: number } | null;
  /** Goes up each time that the keyboard comes back to the panel. */
  home: number;
  /** The artifact has the whole window, and the panel goes. The page has the way back to it. */
  full?: true;
}
declare global { interface Window { reslopeReader?: ReaderState | null; } }

/** Says how the reader stands now. The app reads the variable after the event. */
export function tell(state: ReaderState | null) {
  if (JSON.stringify(state) === JSON.stringify(window.reslopeReader ?? null)) return;
  window.reslopeReader = state;
  window.dispatchEvent(new Event("reslope:reader"));
}
