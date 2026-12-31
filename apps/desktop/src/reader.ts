import type { Reader, ReaderAct } from "./app/calls";
import { follow, type Following } from "./follow";

/**
 * All that the app and the interface say to each other about an open artifact, as in sidebar.ts: in the interface's own frame, which no uploaded page can reach, and without a preload script.
 * The other end is `apps/web/src/desktop/reader-bar.tsx`.
 */
export const scripts = {
  read: "JSON.stringify(window.reslopeReader ?? null)",
  change: `new Promise(done => addEventListener("reslope:reader", () => done(), { once: true }))`,
  /** `x` is where the buttons begin, in pixels of the page, and `color` what the panel's part above the menu has. Two times JSON, so that both stay values. */
  act: (act: ReaderAct, on: boolean, x: number, color: string) => `{
    const { color, ...detail } = JSON.parse(${JSON.stringify(JSON.stringify({ act, on, x, color }))});
    document.documentElement.style.setProperty("--reader-tab", color);
    void dispatchEvent(new CustomEvent("reslope:reader-act", { detail }));
  }`,
};

const one = <T,>(value: unknown, ...known: T[]) => known.includes(value as T);
const count = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
const length = (value: unknown) => Number.isFinite(value) && Math.abs(value as number) < 100_000;

/** Takes the whole answer, or nothing of it. */
export function readReader(answer: unknown): Reader | null {
  if (typeof answer !== "string" || answer.length > 2000) return null;
  let value;
  try { value = JSON.parse(answer); } catch { return null; }
  if (!value || typeof value !== "object") return null;
  const { title, comments, share, more, word, open, tab, home, full } = value;
  if (comments !== null && !(comments && (comments.open === null || count(comments.open)) && count(comments.unread) && typeof comments.ready === "boolean")) return null;
  if (tab !== null && !(tab && length(tab.left) && length(tab.width) && tab.width > 0 && (tab.gone === undefined || count(tab.gone)))) return null;
  if (title !== undefined && !(typeof title === "string" && title.length <= 200)) return null;
  if (typeof share !== "boolean" || !one(full, true, undefined) || !one(more, true, false, undefined) || !count(home) || !one(word, "older", "draft", "retired", null) || !one(open, "comments", "share", "more", "dialog", null)) return null;
  // One line, and nothing that turns the direction of what stands beside it.
  const name = title?.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").trim();
  return { ...name && { title: name }, comments: comments && { open: comments.open, unread: comments.unread, ready: comments.ready }, share, ...more === false && { more }, word, open, tab: tab && { left: tab.left, width: tab.width, ...tab.gone && { gone: tab.gone } }, home, ...full && { full } };
}

export interface PageReader extends Following {
  /** The last that the page has said. Null if no artifact is open. */
  state(): Reader | null;
  /** The page does not answer, so only the way back works. */
  silent(): boolean;
  /** True once the page has heard it. */
  press(act: ReaderAct, on: boolean, x: number, color: string): Promise<boolean>;
}

/** Knows how the reader of one server's page stands. `changed` hears of each new state, and `home` that the page gives the keyboard back to the button of what closed last. */
export function createReader(run: (script: string) => Promise<unknown>, changed: () => void, home: (from: Exclude<ReaderAct, "back" | "full">) => void, options: { patience?: number; rest?: number } = { rest: 50 }): PageReader {
  let state: Reader | null = null, silent = false, closed: Exclude<ReaderAct, "back" | "full"> = "more";
  const following = follow(run, scripts, (what, answer) => {
    const before = state, late = what === "late";
    const next = late ? state : readReader(answer);
    if (late === silent && JSON.stringify(next) === JSON.stringify(state)) return;
    [state, silent] = [next, late];
    // A question comes from the menu.
    if (before?.open && before.open !== next?.open) closed = before.open === "dialog" ? "more" : before.open;
    changed();
    // Whatever is open keeps the keyboard, also the comments.
    if (before && next && next.home > before.home && next.open === null) home(closed);
  }, options);
  return {
    ...following,
    state: () => state,
    silent: () => silent,
    press: (...what) => following.act(scripts.act(...what)),
  };
}
