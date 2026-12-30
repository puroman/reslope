import { router, useLocalSearchParams } from "expo-router";
import { useCallback } from "react";
import { placement } from "@/native-shortcut";
import { Shortcut } from "@/screens/shortcut";
import { openShortcut } from "@/shortcuts";

export default function Launch() {
  const { key, turn } = useLocalSearchParams<{ key: string; turn: string }>();
  const resolve = useCallback((signal: AbortSignal) => openShortcut(placement, key, signal), [key]);
  return <Shortcut key={key + "/" + turn} resolve={resolve} onBack={() => router.dismissTo("/")} onCopies={() => router.navigate("/offline")} />;
}
