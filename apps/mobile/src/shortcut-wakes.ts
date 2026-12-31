import { router } from "expo-router";
import { useEffect } from "react";
import { watchActions } from "@/native-shortcut";
import { launchRoute } from "@/shortcut-route";

let pending: ReturnType<typeof launchRoute> = null;
let onReady: (() => void) | undefined;
export const awaitingShortcut = () => !!pending;

/** Listen even while the secure account list is still being loaded. Only the last tap matters. */
export function listenForActions() {
  return watchActions(key => {
    const route = launchRoute(key);
    if (!route) return;
    pending = route;
    onReady?.();
  });
}

export function ShortcutWakes() {
  useEffect(() => {
    onReady = () => {
      if (!pending) return;
      const destination = pending;
      pending = null;
      router.navigate(destination);
    };
    onReady();
    return () => { onReady = undefined; };
  }, []);
  return null;
}
