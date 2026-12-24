import { useEffect, useEffectEvent, type RefObject } from "react";
import { barEnd } from "./place-card";

/**
 * A keyboard on screen leaves little of the page. While `typing` in a sheet, the preview takes only what is free between the bar and the sheet,
 * and `reveal` scrolls the commented place into that part once.
 */
export function useRoomToWrite(workspace: RefObject<HTMLElement | null>, typing: boolean, reveal: () => void) {
  const show = useEffectEvent(reveal);
  useEffect(() => {
    const page = workspace.current?.closest<HTMLElement>("[data-floating]"), sheet = workspace.current?.querySelector<HTMLElement>(":is(.activity-panel, .comment-composer-sheet):not([data-leaving] *)");
    const area = window.visualViewport;
    if (!typing || !page || !sheet || !area) return;
    const measure = () => {
      const top = Math.max(barEnd(sheet), area.offsetTop);
      page.style.setProperty("--typing-top", `${top}px`);
      // Where the sheet comes to rest, also while it still slides in.
      page.style.setProperty("--typing-height", `${Math.max(0, sheet.offsetTop - top)}px`);
    };
    measure();
    page.dataset.typing = "";
    // The page in the frame learns its new height with the next frame.
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => show()); });
    const size = new ResizeObserver(measure), listening = new AbortController();
    size.observe(sheet);
    for (const change of ["resize", "scroll"]) area.addEventListener(change, measure, { signal: listening.signal });
    return () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      listening.abort();
      delete page.dataset.typing;
      for (const name of ["--typing-top", "--typing-height"]) page.style.removeProperty(name);
    };
  }, [workspace, typing]);
}
