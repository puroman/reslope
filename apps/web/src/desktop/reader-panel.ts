import type { ReaderActionsProps } from "@reslope/ui/comments/reader-actions";
import type { InPanel } from "../reader-group";

/** What the app's top panel draws for an open artifact. Codes and numbers only: the panel has its own words, so no page can write there. */
interface ReaderState {
  /** Null for a person who has no comments here. `open` is null until they are counted, and only when `ready` does a press on the button do something. */
  comments: { open: number | null; unread: number; ready: boolean } | null;
  share: boolean;
  word: InPanel["word"];
  /** With a dialog open, the page takes only the way back. */
  open: "comments" | InPanel["open"];
  /** The place of the open menu along the panel's edge, in pixels of the page. */
  tab: { left: number; width: number } | null;
  /** Goes up each time that the keyboard comes back to the panel. */
  home: number;
}
declare global { interface Window { reslopeReader?: ReaderState | null; /** The app has the reader's controls in its panel. Nothing sets it yet. */ reslopePanel?: true } }

export const inPanel = "reslopePanel" in window;

/** Says how the reader stands now. The app reads the variable after the event. */
export function tell(state: ReaderState | null) {
  if (JSON.stringify(state) === JSON.stringify(window.reslopeReader ?? null)) return;
  window.reslopeReader = state;
  window.dispatchEvent(new Event("reslope:reader"));
}

type Discussion = Pick<ReaderActionsProps, "comments" | "like">;
const none: Discussion = {};
let discussion = none;
const listeners = new Set<() => void>();
/** Comments and likes are known deep inside the discussion. The group takes them from here. */
export const discussions = {
  get: () => discussion,
  set(next = none) { discussion = next; for (const changed of listeners) changed(); },
  subscribe(changed: () => void) { listeners.add(changed); return () => { listeners.delete(changed); }; },
};
