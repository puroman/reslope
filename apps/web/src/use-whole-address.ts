import { useSyncExternalStore } from "react";
import { useLocation } from "react-router";

const still = () => () => {};
/** This page as a sign-in returns to it. The server never gets the part after "#", so the browser adds it. */
export function useWholeAddress() {
  const { pathname, search } = useLocation();
  return pathname + search + useSyncExternalStore(still, () => window.location.hash, () => "");
}
