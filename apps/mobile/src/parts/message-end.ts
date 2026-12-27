import { useEffect, useRef } from "react";
import { AccessibilityInfo } from "react-native";
import type { MessageProps } from "./message";

/** Says a message, and ends it after the time that Android gives its own. The function it returns ends it with something else. */
export function useMessageEnd({ text, action, stays, onDone }: MessageProps) {
  const ended = useRef(false);
  const end = (how: () => void) => {
    if (ended.current) return;
    ended.current = true;
    how();
  };
  useEffect(() => {
    ended.current = false;
    AccessibilityInfo.announceForAccessibility(text);
    if (stays) return;
    const timer = setTimeout(() => end(onDone), action ? 10_000 : 4_000);
    return () => clearTimeout(timer);
    // Once per message: a new callback does not start the time again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, stays]);
  return end;
}
