import { requireOptionalNativeModule } from "expo";
import { setBackgroundColorAsync } from "expo-system-ui";
import { useSyncExternalStore } from "react";
import { Uniwind } from "uniwind";
import { appearances, layouts, offlineLimits, type Appearance, type Layout, type Place } from "@/data";
import { jsonFile } from "@/files";

const file = jsonFile("settings.json");
const listeners = new Set<() => void>();
let settings = load();
// Before the first page is drawn.
if (settings.appearance !== "system") show(settings.appearance);
else tellAndroid("system");

/** For the whole app, also for the system's own parts. */
function show(appearance: Appearance) {
  Uniwind.setTheme(appearance);
  tellAndroid(appearance);
  // What lies behind the pages was made black or white as the phone is set, and is seen until the first page is there. "Null" makes it anew.
  void setBackgroundColorAsync(null).catch(() => {});
}

/** `modules/night-mode`. Android keeps it, so each start says it again. */
function tellAndroid(appearance: Appearance) {
  requireOptionalNativeModule<{ set(appearance: Appearance): void }>("NightMode")?.set(appearance);
}

function layoutOf(value: unknown) { return layouts.find(each => each === value); }

function load(): { allowsHttp: boolean; layout: Layout; layouts: Record<string, Layout>; appearance: Appearance; controlsPlace: Place; offlineLimit: number } {
  let kept: { allowsHttp?: unknown; layout?: unknown; layouts?: unknown; twoColumns?: unknown; appearance?: unknown; controlsPlace?: Partial<Record<keyof Place, unknown>> | null; offlineLimit?: unknown } | null | undefined;
  try { kept = JSON.parse(file.read() ?? ""); } catch { /* Nothing is kept yet, or it cannot be read. */ }
  const { side, height } = kept?.controlsPlace ?? {};
  // Only a clear yes counts.
  return { allowsHttp: kept?.allowsHttp === true, 
    // Before there were three, the choice was between one column and two.
    layout: layoutOf(kept?.layout) ?? (kept?.twoColumns === true ? "small" : "large"),
    layouts: Object.fromEntries(Object.entries(kept?.layouts ?? {}).flatMap(([view, value]) => { const layout = layoutOf(value); return layout ? [[view, layout]] : []; })),
    appearance: appearances.find(each => each === kept?.appearance) ?? "system",
    controlsPlace: { side: side === "left" ? side : "right", height: typeof height === "number" && height >= 0 && height <= 1 ? height : 0 },
    offlineLimit: offlineLimits.find(each => each === kept?.offlineLimit) ?? offlineLimits[1] };
}

/** "Allow unencrypted servers": whether the app may use http, for all servers. */
export const allowsHttp = () => settings.allowsHttp;

export const setAllowsHttp = (on: boolean) => change({ allowsHttp: on });

/** For all accounts: "Default layout", or the one of a view. */
export const setLayout = (layout: Layout, view?: string) => change(view === undefined ? { layout } : { layouts: { ...settings.layouts, [view]: layout } });

/** Where the person left the round button of an open artifact, for all artifacts. */
export const setControlsPlace = (place: Place) => change({ controlsPlace: place });

/** "Offline storage": the bytes that all copies together may take. */
export const offlineLimit = () => settings.offlineLimit;
/** A lower one deletes nothing. */
export const setOfflineLimit = (bytes: number) => change({ offlineLimit: bytes });

/** "Appearance", for the whole app. */
export function setAppearance(appearance: Appearance) {
  change({ appearance });
  show(appearance);
}

function change(next: Partial<typeof settings>) {
  settings = { ...settings, ...next };
  try { file.write(JSON.stringify(settings)); } catch {
    // A phone without space cannot keep a yes, which then holds until the app is closed. But an earlier yes must not
    // come back after a no, and without a file the answer is no.
    if (!settings.allowsHttp) file.remove();
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const useAllowsHttp = () => useSyncExternalStore(subscribe, allowsHttp);
export const useLayoutSetting = () => useSyncExternalStore(subscribe, () => settings.layout);
export const useLayouts = () => useSyncExternalStore(subscribe, () => settings.layouts);
export const useAppearance = () => useSyncExternalStore(subscribe, () => settings.appearance);
export const useOfflineLimit = () => useSyncExternalStore(subscribe, offlineLimit);
export const useControlsPlace = () => useSyncExternalStore(subscribe, () => settings.controlsPlace);
