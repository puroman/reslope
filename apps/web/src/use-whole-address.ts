import { useSyncExternalStore } from "react";
import { useLocation } from "react-router";

const still = () => () => {};
/** This page as a sign-in returns to it. The server never gets the part after "#", so the browser adds it. */
export function useWholeAddress() {
  const { pathname, search } = useLocation();
  return pathname + search + useSyncExternalStore(still, () => window.location.hash, () => "");
}

/** The part after "#", empty while the browser takes over the page of the server, which never got it. */
export function useHash() {
  const { hash } = useLocation();
  return useSyncExternalStore(still, () => true, () => false) ? hash : "";
}
