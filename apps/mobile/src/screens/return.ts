import { useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { AppState } from "react-native";
import { shortcutTurn } from "@/shortcut-route";

/** Resume only the visible screen. The system can activate the app on either
 * side of an intent, before the navigator has covered the previous screen. */
export function useOnReturn(refresh: () => void) {
  useFocusEffect(useCallback(() => {
    let here = true;
    const turn = shortcutTurn();
    refresh();
    const { remove } = AppState.addEventListener("change", state => {
      if (state === "active") requestAnimationFrame(() => {
        if (here && turn === shortcutTurn() && AppState.currentState === "active") refresh();
      });
    });
    return () => { here = false; remove(); };
  }, [refresh]));
}
