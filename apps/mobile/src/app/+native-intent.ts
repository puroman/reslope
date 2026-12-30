import { fromLauncher } from "@/shortcut-route";

/** No external parameters pass through. In particular an auth callback delivered to Android is not a navigation. */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  const route = fromLauncher(path);
  if (route) return route;
  return __DEV__ && /^dev\.reslope\.app:\/+state\//.test(path) ? path : initial ? "/" : null;
}
