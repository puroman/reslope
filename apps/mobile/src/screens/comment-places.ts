import { useEffect, useRef, type ComponentRef } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent, ScrollView } from "react-native";

export type Places = ReturnType<typeof usePlaces>;

/** Where the list and the open discussion have been scrolled to. A phone that turns makes them anew in another width, and there they
    begin with the part that was at the top. */
export function usePlaces(side: boolean, open: boolean) {
  const parts = useRef(new Map<string, { part: number; side: boolean }>()), went = useRef<string>(undefined);
  useEffect(() => { parts.current.clear(); went.current = undefined; }, [open]);
  return {
    onScroll(name: string, { nativeEvent: { contentOffset, contentSize } }: NativeSyntheticEvent<NativeScrollEvent>) {
      const now = parts.current.get(name);
      // The old one can still say something after the new one is there.
      if (contentSize.height > 0 && (!now || now.side === side)) parts.current.set(name, { part: contentOffset.y / contentSize.height, side });
    },
    /** What scrolls has this height now. */
    onHeight(name: string, height: number, scroll: ComponentRef<typeof ScrollView> | null) {
      const now = parts.current.get(name);
      if (!now || now.side === side || !height) return;
      parts.current.set(name, { ...now, side });
      // A frame later, as Android needs it.
      requestAnimationFrame(() => scroll?.scrollTo({ y: now.part * height, animated: false }));
    },
    /** The discussion goes to the comment that the person came for, but only once. */
    goes(message: string) {
      if (went.current === message) return false;
      went.current = message;
      return true;
    },
  };
}
