import { useEffect, useState, type RefObject } from "react";

/** A keyboard on screen takes at least this much. The bar that a phone shows with a real keyboard is lower. */
const KEYBOARD = 120;

/** Tells the stylesheet how much of the window the on-screen keyboard leaves free. Answers whether the keyboard is there. */
export function useVisibleArea(workspace: RefObject<HTMLElement | null>) {
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const area = window.visualViewport, style = (workspace.current?.closest<HTMLElement>(".fs-viewer") ?? workspace.current)?.style;
    if (!area || !style) return;
    const measure = () => {
      style.setProperty("--comment-viewport-height", `${area.height}px`);
      style.setProperty("--comment-keyboard-inset", `${Math.max(0, innerHeight - area.height - area.offsetTop)}px`);
      setKeyboard(innerHeight - area.height * area.scale > KEYBOARD);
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
  return keyboard;
}
