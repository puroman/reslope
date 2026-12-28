import { useEffect, useEffectEvent, type RefObject } from "react";
import { useNavigation, useRevalidator } from "react-router";
import { refreshQuietly } from "./keep-library";

/** Something of one's own was published while the library was open. */
export const LIBRARY_CHANGED = "reslope:library-changed";

/** How often the open library asks what is new. */
const EVERY = 30_000;
/** Coming back to the window sooner than this after an answer asks nothing. */
const RECENT = 2000;
/** The press that brings a person back to the window still finds the card it was meant for. */
const AFTER_PRESS = 300;
const TICK = 250;

/** Brings what is new into the open library: by itself, soon after the window is used again, and at once after an own upload. It waits while the list is scrolled or something is open over it, so nothing moves under a person. */
export function useFreshLibrary(scroller: RefObject<HTMLElement | null>, enabled: boolean) {
  const { revalidate } = useRevalidator(), { state } = useNavigation();
  const calm = () => !scroller.current?.scrollTop && !document.querySelector("[role=menu], [role=dialog], [role=alertdialog], dialog[open]");
  const ready = useEffectEvent(() => state === "idle" && calm());
  const ask = useEffectEvent((dropped: () => void) => refreshQuietly(revalidate, () => {
    const still = calm();
    if (!still) dropped();
    return still;
  }));
  useEffect(() => {
    if (!enabled) return;
    let answered = Date.now(), due = answered + EVERY, asking = false;
    const back = () => { due = Math.min(due, Math.max(Date.now() + AFTER_PRESS, answered + RECENT)); };
    const changed = () => { due = 0; };
    async function look() {
      if (asking || document.hidden || Date.now() < due || !ready()) return;
      asking = true;
      due = Infinity;
      let again = false;
      await ask(() => { again = true; });
      answered = Date.now();
      due = again ? 0 : Math.min(due, answered + EVERY);
      asking = false;
    }
    const timer = setInterval(() => void look(), TICK);
    const listening = new AbortController(), { signal } = listening;
    window.addEventListener("focus", back, { signal });
    document.addEventListener("visibilitychange", back, { signal });
    window.addEventListener(LIBRARY_CHANGED, changed, { signal });
    return () => { listening.abort(); clearInterval(timer); };
  }, [enabled]);
}
