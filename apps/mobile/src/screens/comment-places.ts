import { useEffect, useRef, type ComponentRef } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent, ScrollView } from "react-native";

export type Places = ReturnType<typeof usePlaces>;

/** Where the list and the open discussion have been scrolled to. A phone that turns makes them anew in another width, and there they
    begin with the part that was at the top. For a second that goes on with each new height: Android measures its sheet more than once, and the first
    one can be far too high. */
export function usePlaces(side: boolean, open: boolean) {
  const parts = useRef(new Map<string, { part: number; side: boolean; until?: number; /** For this height. */ high?: number; /** It was seen at its place in a box of this height. */ box?: number }>()), went = useRef<string>(undefined);
  useEffect(() => { parts.current.clear(); went.current = undefined; }, [open]);
  return {
    onScroll(name: string, { nativeEvent: { contentOffset: { y }, contentSize: { height }, layoutMeasurement: { height: box } } }: NativeSyntheticEvent<NativeScrollEvent>) {
      const now = parts.current.get(name);
      // The old one can still say something after the new one is there.
      if (!(height > 0) || now && now.side !== side) return;
      if (now && Date.now() < now.until!) {
        const place = now.part * now.high!, same = Math.abs(height - now.high!) <= 1;
        if (same && Math.abs(y - place) <= 2) { now.box = box; return; }
        // TalkBack, VoiceOver and a mouse wheel tell of no drag. But what was at its place and leaves it without a new size was moved by somebody. The start needs
        // no move of the app, so nothing tells that it is there.
        if (!same || now.box !== box && place > 2) return;
      }
      parts.current.set(name, { part: y / height, side });
    },
    /** What scrolls has this height now. */
    onHeight(name: string, height: number, scroll: ComponentRef<typeof ScrollView> | null) {
      const now = parts.current.get(name);
      if (!now || !height) return;
      const until = now.side === side ? now.until : Date.now() + 1000;
      if (!(Date.now() < until!)) return;
      parts.current.set(name, { part: now.part, side, until, high: height });
      // A frame later, as Android needs it.
      requestAnimationFrame(() => { if (parts.current.get(name)?.until) scroll?.scrollTo({ y: now.part * height, animated: false }); });
    },
    /** The person drags it: from now on their place counts, also before a frame that still waits. */
    release(name: string) {
      const now = parts.current.get(name);
      if (now?.side === side) delete now.until;
    },
    /** The app itself goes somewhere else in it. Unlike a drag, that can come before the first height of the new one, and then the old place is no longer wanted. */
    leave(name: string) {
      const now = parts.current.get(name);
      if (now?.side === side) delete now.until;
      else parts.current.delete(name);
    },
    /** The discussion goes to the comment that the person came for, but only once. */
    goes(message: string) {
      if (went.current === message) return false;
      went.current = message;
      return true;
    },
  };
}
