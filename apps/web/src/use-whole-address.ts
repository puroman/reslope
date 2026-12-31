import { useSyncExternalStore } from "react";
import { useLocation } from "react-router";

const still = () => () => {};
/** The part after "#". The server never gets it, so while the browser takes over the page of the server it is empty here too. */
export function useHash() {
  const { hash } = useLocation();
  return useSyncExternalStore(still, () => true, () => false) ? hash : "";
}
/** This page as a sign-in returns to it. */
export function useWholeAddress() {
  const { pathname, search } = useLocation();
  return pathname + search + useHash();
}
