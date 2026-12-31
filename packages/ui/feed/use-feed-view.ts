import { useEffect, useState, useSyncExternalStore } from "react";
import { readLocal, subscribeStore, writeLocal } from "../local-store";
import type { FeedView } from "./controls";

/** The layout of a view that the person has not set, and what they chose in each of the others. */
const usual = "reslope:view", chosen = "reslope:views";
/** Old addresses and an earlier version say "grid" and "list". */
const known = new Map<unknown, FeedView>([["large", "large"], ["small", "small"], ["table", "table"], ["grid", "small"], ["list", "table"]]);

const usualView = () => known.get(readLocal(usual)) ?? "small";
function choices(): Record<string, unknown> {
  try { return Object(JSON.parse(readLocal(chosen) ?? "{}")); } catch { return {}; }
}

/** How one view of the library is laid out: `place` is a collection, a part of the library, or a page. Each keeps its own. */
export function useFeedView(place: string, query: string | null = null) {
  const requested = known.get(query);
  const saved = useSyncExternalStore<FeedView>(subscribeStore, () => known.get(choices()[place]) ?? usualView(), () => "small");
  /** Without storage, a choice holds while the page is open. */
  const [now, setNow] = useState<{ place: string; view: FeedView }>();
  const keep = (view: FeedView) => writeLocal(chosen, JSON.stringify({ ...choices(), [place]: view }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (requested) keep(requested); }, [place, requested]);
  return {
    view: (now?.place === place ? now.view : undefined) ?? requested ?? saved,
    setView(view: FeedView) { setNow({ place, view }); keep(view); },
  };
}

export const useUsualView = () => [useSyncExternalStore<FeedView>(subscribeStore, usualView, () => "small"), (view: FeedView) => writeLocal(usual, view)] as const;
