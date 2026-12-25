import { useSyncExternalStore } from "react";
import { jsonFile } from "@/files";

const file = jsonFile("settings.json");
const listeners = new Set<() => void>();
let settings = load();

function load(): { allowsHttp: boolean } {
  let kept;
  try { kept = JSON.parse(file.read() ?? ""); } catch { /* Nothing is kept yet, or it cannot be read. */ }
  // Only a clear yes counts.
  return { allowsHttp: kept?.allowsHttp === true };
}

/** "Allow unencrypted servers": whether the app may use http, for all servers. */
export const allowsHttp = () => settings.allowsHttp;

export function setAllowsHttp(on: boolean) {
  settings = { ...settings, allowsHttp: on };
  try { file.write(JSON.stringify(settings)); } catch {
    // A phone without space cannot keep a yes, which then holds until the app is closed. But an earlier yes must not
    // come back after a no, and without a file the answer is no.
    if (!on) file.remove();
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const useAllowsHttp = () => useSyncExternalStore(subscribe, allowsHttp);
