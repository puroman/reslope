import { useSyncExternalStore } from "react";

/** The phone layout's breakpoint. Keep in step with the `max-width: 720px` block in globals.css. */
export const PHONE_QUERY = "(max-width: 720px)";

/** A window so low for the text in it, for example at 200% zoom, that fixed bars would leave no room for what they belong to. */
const LOW_QUERY = "(max-height: 35em)";

function subscribeQuery(queryText: string) {
  return (onChange: () => void) => {
    if (typeof window === "undefined" || !window.matchMedia) return () => {};
    const query = window.matchMedia(queryText);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  };
}

const subscribePhone = subscribeQuery(PHONE_QUERY);

const matches = (query: string) => typeof window !== "undefined" && Boolean(window.matchMedia?.(query).matches);
export const isPhone = () => matches(PHONE_QUERY);

const subscribeLow = subscribeQuery(LOW_QUERY);
export const isLow = () => matches(LOW_QUERY);
export function useLow(): boolean {
  return useSyncExternalStore(subscribeLow, isLow, () => false);
}

/** Where the comments open in a sheet: at phone width, and in a window too low for a card beside the text, such as a phone on its side. */
const SHEET_QUERY = `${PHONE_QUERY}, (max-height: 499px)`;
const subscribeSheet = subscribeQuery(SHEET_QUERY);
export const isSheet = () => matches(SHEET_QUERY);
export function useSheet(): boolean {
  return useSyncExternalStore(subscribeSheet, isSheet, () => false);
}

/** A phone itself, and not a window on a computer that is as narrow as one. */
const HANDHELD_QUERY = `${PHONE_QUERY} and (pointer: coarse)`;
const subscribeHandheld = subscribeQuery(HANDHELD_QUERY);
const isHandheld = () => matches(HANDHELD_QUERY);
export function useHandheld(): boolean {
  return useSyncExternalStore(subscribeHandheld, isHandheld, () => false);
}

/** True at phone width. The server renders the desktop layout; phones switch after hydration. */
export function usePhone(): boolean {
  return useSyncExternalStore(subscribePhone, isPhone, () => false);
}
