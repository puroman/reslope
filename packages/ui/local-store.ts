import { useRef, useSyncExternalStore } from "react";

export const STORE_EVENT = "reslope:store";
const events = ["storage", STORE_EVENT];
export function subscribeStore(update: () => void) {
  for (const event of events) window.addEventListener(event, update);
  return () => { for (const event of events) window.removeEventListener(event, update); };
}

export function readLocal(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

export function writeLocal(key: string, raw: string | null) {
  try {
    if (raw !== null) localStorage.setItem(key, raw);
    else localStorage.removeItem(key);
    return true;
  } catch { return false; }
  finally {
    // Subscribers read again even when the browser refused a write.
    try { window.dispatchEvent(new Event(STORE_EVENT)); } catch { /* No browser event target. */ }
  }
}

export function useLocalJson<T>(key: string, parse: (raw: string | null) => T, empty: T) {
  const previous = useRef<{ text: string | null; parsed: T } | null>(null);
  function read() {
    const text = readLocal(key);
    if (previous.current && previous.current.text === text) return previous.current.parsed;
    const parsed = parse(text);
    previous.current = { text, parsed };
    return parsed;
  }
  return useSyncExternalStore(subscribeStore, read, () => empty);
}
