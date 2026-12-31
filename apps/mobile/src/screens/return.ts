import { useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { AppState, Platform } from "react-native";
import { shortcutTurn } from "@/shortcut-route";

/** SpringBoard can activate the app a few frames before delivering its App
 * Intent. Defer only background refreshes. Opening a new page never waits.
 * Leaving, including saving a draft, must still happen immediately. */
export function onActivity(change: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const { remove } = AppState.addEventListener("change", state => {
    clearTimeout(timer);
    if (state === "active" && Platform.OS === "ios") timer = setTimeout(change, 500);
    else change();
  });
  return () => { remove(); clearTimeout(timer); };
}

/** Only the screen still in front after a resume gets to refresh. */
export function useOnReturn(refresh: () => void) {
  useFocusEffect(useCallback(() => {
    let here = true;
    const turn = shortcutTurn();
    refresh();
    const remove = onActivity(() => {
      if (AppState.currentState === "active") requestAnimationFrame(() => {
        if (here && turn === shortcutTurn() && AppState.currentState === "active") refresh();
      });
    });
    return () => { here = false; remove(); };
  }, [refresh]));
}
