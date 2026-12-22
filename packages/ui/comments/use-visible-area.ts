import { useEffect, type RefObject } from "react";

/** Tells the stylesheet how much of the window the on-screen keyboard leaves free. */
export function useVisibleArea(workspace: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const area = window.visualViewport, style = (workspace.current?.closest<HTMLElement>(".fs-viewer") ?? workspace.current)?.style;
    if (!area || !style) return;
    const measure = () => {
      style.setProperty("--comment-viewport-height", `${area.height}px`);
      style.setProperty("--comment-keyboard-inset", `${Math.max(0, innerHeight - area.height - area.offsetTop)}px`);
    };
    const mounted = new AbortController();
    measure();
    for (const change of ["resize", "scroll"]) area.addEventListener(change, measure, { signal: mounted.signal });
    return () => {
      mounted.abort();
      style.removeProperty("--comment-viewport-height");
      style.removeProperty("--comment-keyboard-inset");
    };
  }, [workspace]);
}
