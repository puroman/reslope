import { useEffect, useRef, type ComponentRef } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent, ScrollView } from "react-native";

export type Places = ReturnType<typeof usePlaces>;

/** Where the list and the open discussion have been scrolled to. A phone that turns makes them anew in another width, and there they
    begin with the part that was at the top. For a second that goes on with each new height: Android measures its sheet more than once, and the first
    one can be far too high. */
export function usePlaces(side: boolean, open: boolean) {
  const parts = useRef(new Map<string, { part: number; side: boolean; until?: number }>()), went = useRef<string>(undefined);
  useEffect(() => { parts.current.clear(); went.current = undefined; }, [open]);
  return {
    onScroll(name: string, { nativeEvent: { contentOffset, contentSize } }: NativeSyntheticEvent<NativeScrollEvent>) {
      const now = parts.current.get(name);
      // The old one can still say something after the new one is there, and the new one has not found its place yet.
      if (contentSize.height > 0 && (!now || now.side === side && !(Date.now() < now.until!))) parts.current.set(name, { part: contentOffset.y / contentSize.height, side });
    },
    /** What scrolls has this height now. */
    onHeight(name: string, height: number, scroll: ComponentRef<typeof ScrollView> | null) {
      const now = parts.current.get(name);
      if (!now || !height) return;
      if (now.side !== side) parts.current.set(name, { ...now, side, until: Date.now() + 1000 });
      else if (!(Date.now() < now.until!)) return;
      // A frame later, as Android needs it.
      requestAnimationFrame(() => { if (parts.current.get(name)?.until) scroll?.scrollTo({ y: now.part * height, animated: false }); });
    },
    /** The person drags it: from now on their place counts, also before a frame that still waits. */
    release(name: string) {
      const now = parts.current.get(name);
      if (now?.side === side) delete now.until;
    },
    /** The discussion goes to the comment that the person came for, but only once. */
    goes(message: string) {
      if (went.current === message) return false;
      went.current = message;
      return true;
    },
  };
}
