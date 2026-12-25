import { useSyncExternalStore } from "react";
import { jsonFile } from "@/files";

const file = jsonFile("settings.json");
const listeners = new Set<() => void>();
let settings = load();

function load(): { allowsHttp: boolean; twoColumns: boolean } {
  let kept;
  try { kept = JSON.parse(file.read() ?? ""); } catch { /* Nothing is kept yet, or it cannot be read. */ }
  // Only a clear yes counts.
  return { allowsHttp: kept?.allowsHttp === true, twoColumns: kept?.twoColumns === true };
}

/** "Allow unencrypted servers": whether the app may use http, for all servers. */
export const allowsHttp = () => settings.allowsHttp;

export const setAllowsHttp = (on: boolean) => change({ allowsHttp: on });

/** "Library layout", for all accounts. */
export const setTwoColumns = (on: boolean) => change({ twoColumns: on });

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
export const useTwoColumns = () => useSyncExternalStore(subscribe, () => settings.twoColumns);
