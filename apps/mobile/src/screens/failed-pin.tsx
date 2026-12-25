import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { PixelRatio } from "react-native";
import type { Library } from "@/data";
import { t } from "@/i18n";
import { Message } from "@/parts/message";
import { pinsOf } from "@/pins";

/** Leaves the message two lines at most. */
function short(title: string) {
  const letters = [...title], most = Math.floor(60 / PixelRatio.getFontScale());
  return letters.length > most ? `${letters.slice(0, most - 1).join("").trimEnd()}…` : title;
}

/** What a page of a library says if the server did not pin. Only the page on top says it, once and over all its lists: the
    place where the person pinned can be closed by then. */
export function useFailedPin({ id }: Library) {
  const [message, setMessage] = useState<{ text: string; key: number }>();
  useFocusEffect(useCallback(() => {
    const pins = pinsOf(id), look = () => {
      const failed = pins.takeFailed(), title = failed && short(failed.artifact.title);
      if (title !== undefined) setMessage({ key: Date.now(), text: failed!.pinned ? t("Couldn’t pin “{title}”", { title }) : t("Couldn’t unpin “{title}”", { title }) });
    };
    look();
    return pins.subscribe(look);
  }, [id]));
  return message && <Message key={message.key} text={message.text} onDone={() => setMessage(undefined)} />;
}
