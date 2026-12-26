import { useEffect, useEffectEvent, useRef } from "react";
import { AppState, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";

export interface Stretch { y: number; height: number }

/** The web's numbers: the time between two looks, and how much of a long thing is enough. */
const look = 400, strip = 80;

/** Whether half of a thing, or a strip of a long one, shows in the box. */
export const isInSight = (thing: Stretch, box: Stretch) =>
  thing.height > 0 && Math.min(thing.y + thing.height, box.y + box.height) - Math.max(thing.y, box.y) >= Math.min(thing.height / 2, strip);

/** Tells which things somebody sees in what scrolls: those in sight at two looks in a row. Scrolling past quickly does not count, nor
    does an app that is away. The things lie right in what scrolls, and `there` names those that still do.
    Nothing is seen while it is `covered`. */
export function useSights(see: (ids: string[]) => void, there: string[], covered = false) {
  const box = useRef<Stretch>({ y: 0, height: 0 }), things = useRef(new Map<string, Stretch>()), covers = useRef(new Set<Promise<void>>());
  const report = useEffectEvent((ids: string[]) => see(ids.filter(id => there.includes(id))));
  const isCovered = useEffectEvent(() => covered || covers.current.size > 0);
  useEffect(() => {
    let before: string[] = [];
    const timer = setInterval(() => {
      const now = AppState.currentState === "active" && !isCovered() ? [...things.current].filter(([, thing]) => isInSight(thing, box.current)).map(([id]) => id) : [];
      const seen = now.filter(id => before.includes(id));
      before = now;
      if (seen.length) report(seen);
    }, look);
    return () => clearInterval(timer);
  }, []);
  return {
    /** Something lies over all of it until this is settled. An iPhone counts an app under its browser as active. */
    async behind(cover: Promise<void>) {
      covers.current.add(cover);
      try { await cover; } finally { covers.current.delete(cover); }
    },
    /** Nothing can lie over what somebody touches, even if a cover has never said that it is gone. */
    onTouch: () => covers.current.clear(),
    onBox: ({ nativeEvent: { layout } }: LayoutChangeEvent) => { box.current.height = layout.height; },
    onScroll: ({ nativeEvent: { contentOffset } }: NativeSyntheticEvent<NativeScrollEvent>) => { box.current.y = contentOffset.y; },
    onThing: (id: string) => ({ nativeEvent: { layout } }: LayoutChangeEvent) => { things.current.set(id, layout); },
  };
}
