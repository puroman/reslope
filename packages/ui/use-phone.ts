import { useSyncExternalStore } from "react";

/** The phone layout's breakpoint. Keep in step with the `max-width: 720px` block in globals.css. */
export const PHONE_QUERY = "(max-width: 720px)";

function subscribeQuery(queryText: string) {
  return (onChange: () => void) => {
    if (typeof window === "undefined" || !window.matchMedia) return () => {};
    const query = window.matchMedia(queryText);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  };
}

const subscribePhone = subscribeQuery(PHONE_QUERY);

export function isPhone(): boolean {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.(PHONE_QUERY).matches);
}

/** True at phone width. The server renders the desktop layout; phones switch after hydration. */
export function usePhone(): boolean {
  return useSyncExternalStore(subscribePhone, isPhone, () => false);
}
