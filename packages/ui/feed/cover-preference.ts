import type { PublicInstance } from "@reslope/contracts/instance";
import { createContext, createElement, useContext, type ReactNode } from "react";
import { useLocalJson, writeLocal } from "../local-store";
import { useUi } from "../runtime";

const Preference = createContext({ allowed: false, enabled: false, save: (_on: boolean): boolean => false });

/** One subscription for the whole library. Storage already separates origins. A mount and a viewer can share one. */
export function CoverPreference({ instance, viewer, children }: {
  instance?: PublicInstance; viewer?: string; children: ReactNode;
}) {
  const { path } = useUi();
  const key = `reslope:illustrated-covers:${path("/")}:${viewer ?? "anonymous"}`;
  // Render the standard preview until hydration has read the person's choice.
  const chosen = useLocalJson(key, value => value !== "off", false);
  const allowed = !!instance && instance.illustratedCovers !== false;
  const value = { allowed, enabled: allowed && chosen, save: (on: boolean) => allowed && writeLocal(key, on ? null : "off") };
  return createElement(Preference.Provider, { value }, children);
}

export const useCoverPreference = () => useContext(Preference);
export const useIllustratedCovers = (): boolean => useCoverPreference().enabled;
