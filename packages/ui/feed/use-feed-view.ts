import { useEffect, useState, useSyncExternalStore } from "react";
import { usePhone } from "../use-phone";
import type { FeedView } from "./controls";

const preference = "reslope:view";
const listeners = new Set<() => void>();

function valid(value: string | null): FeedView | null {
  return value === "feed" || value === "list" || value === "grid" ? value : null;
}
function stored(): FeedView {
  try { return valid(localStorage.getItem(preference)) ?? "grid"; } catch { return "grid"; }
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => { listeners.delete(listener); window.removeEventListener("storage", listener); };
}
function remember(view: FeedView) {
  try { localStorage.setItem(preference, view); } catch { /* This page still honors the local selection. */ }
  for (const listener of listeners) listener();
}

export function useFeedView(query: string | null) {
  const requested = valid(query);
  const saved = useSyncExternalStore<FeedView>(subscribe, stored, () => "grid");
  const [override, setOverride] = useState<FeedView | null>(null);
  const phone = usePhone();
  useEffect(() => { if (requested) remember(requested); }, [requested]);
  return {
    view: phone ? "grid" as const : override ?? requested ?? saved,
    setView(value: FeedView) { setOverride(value); remember(value); },
  };
}
