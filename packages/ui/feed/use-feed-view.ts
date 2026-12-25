import { useEffect, useState, useSyncExternalStore } from "react";
import { readLocal, subscribeStore, writeLocal } from "../local-store";
import type { FeedView } from "./controls";

const preference = "reslope:view";
const valid = (value: string | null): FeedView | null => value === "list" || value === "grid" ? value : null;
const stored = () => valid(readLocal(preference)) ?? "grid";

export function useFeedView(query: string | null) {
  const requested = valid(query);
  const saved = useSyncExternalStore<FeedView>(subscribeStore, stored, () => "grid");
  const [override, setOverride] = useState<FeedView | null>(null);
  useEffect(() => { if (requested) writeLocal(preference, requested); }, [requested]);
  return {
    view: override ?? requested ?? saved,
    setView(value: FeedView) { setOverride(value); writeLocal(preference, value); },
  };
}
