import { useEffect, useRef } from "react";
import { AccessibilityInfo } from "react-native";
import { Bubble } from "./bubble";

export interface MessageProps {
  /** A new text takes the place of the one shown. To show the same text again, give the message a new `key`. */
  text: string;
  action?: { label: string; onPress: () => void };
  /** It stays until it is left out, instead of going by itself. */
  stays?: boolean;
  /** It is over. A message ends once, with this or with its action: leave it out then. */
  onDone: () => void;
}

/** A short message over the bottom of the page. An iPhone has no part of its own for this, so it is drawn here. */
export function Message({ text, action, stays, onDone }: MessageProps) {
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
    // As long as Android shows its own.
    const timer = setTimeout(() => end(onDone), action ? 10_000 : 4_000);
    return () => clearTimeout(timer);
    // Once per message: a new callback does not start the time again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, stays]);
  return <Bubble text={text} action={action && { ...action, onPress: () => end(action.onPress) }} />;
}
