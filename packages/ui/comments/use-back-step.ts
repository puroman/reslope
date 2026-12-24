import { useEffect, useEffectEvent, useRef, useState } from "react";
import { browserRandomId } from "../browser-random-id";
import { linkedComment } from "./core/placement";

/** The mark of the two entries that belong together: the page alone, and the page with a comment or the sheet open over it. */
interface Step { id: string; open: boolean }
const stepNow = () => (window.history.state as { commentStep?: Step } | null)?.commentStep;

let hear: ((event: Event) => void) | null = null, listening = false;
/** Starts to listen. A host with a router calls this before it creates the router: browsers tell the first listener of the window first. */
export function listenForBackSteps() {
  if (listening) return;
  listening = true;
  for (const name of ["popstate", "hashchange"]) window.addEventListener(name, event => hear?.(event));
}

/** The address without the comment it names. */
export function withoutComment(address: string) {
  const url = new URL(address);
  if (new URLSearchParams(url.hash.slice(1)).has("comment")) url.hash = "";
  url.searchParams.delete("thread");
  return url;
}

/**
 * Gives what is open one step in the browser's history: Back closes it, and the next Back leaves. Closing it in another
 * way takes the step out again. `close` answers whether it could close.
 *
 * The page stays the same, so nobody else hears of these steps. The router would load the page anew.
 */
export function useBackStep(open: boolean, close: () => boolean) {
  const [id] = useState(() => (typeof window === "undefined" ? undefined : stepNow()?.id) ?? browserRandomId());
  /** We asked the browser to go back, which it does later. */
  const going = useRef(false);
  const opened = useRef(false);
  const settle = useEffectEvent(() => {
    const step = stepNow(), there = step?.id === id && step.open;
    if (going.current || open === there) return;
    if (!open) { going.current = true; window.history.back(); return; }
    const { state } = window.history, address = window.location.href;
    window.history.replaceState({ ...state, commentStep: { id, open: false } satisfies Step }, "", withoutComment(address));
    window.history.pushState({ ...state, commentStep: { id, open: true } satisfies Step }, "", address);
  });
  useEffect(() => {
    opened.current ||= open;
    // After a reload the comment in the address opens again and keeps its step.
    if (opened.current || !linkedComment(window.location.hash, window.location.search)) settle();
  }, [open]);

  const arrive = useEffectEvent((event: Event) => {
    const step = stepNow();
    if (step?.id !== id) return;
    // Forward to a comment: its address opens it again.
    const named = step.open && linkedComment(window.location.hash, window.location.search) !== undefined;
    if (event.type === "popstate" || !named) event.stopImmediatePropagation();
    if (event.type !== "popstate") return;
    const asked = going.current;
    going.current = false;
    if (named || (open && !asked && !step.open && close())) return;
    settle();
  });
  useEffect(() => {
    const run = (event: Event) => arrive(event);
    listenForBackSteps();
    hear = run;
    return () => { if (hear === run) hear = null; };
  }, []);
}
