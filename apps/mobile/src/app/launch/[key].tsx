import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { useCallback } from "react";
import { placement } from "@/native-shortcut";
import { Shortcut } from "@/screens/shortcut";
import { openShortcut } from "@/shortcuts";

export default function Launch() {
  const { key, turn } = useLocalSearchParams<{ key: string; turn: string }>();
  const resolve = useCallback((signal: AbortSignal) => openShortcut(placement, key, signal), [key]);
  // A later shortcut can cover this route while access changes. Returning via Back
  // must resolve again before any of the previous reader can be shown.
  const focused = useIsFocused();
  if (!focused) return null;
  return <Shortcut key={key + "/" + turn} resolve={resolve} onBack={() => router.dismissTo("/")} onCopies={() => router.navigate("/offline")} />;
}
