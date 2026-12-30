import { takeFirstLink, takeLink } from "@/from-browser";
import { fromLauncher } from "@/shortcut-route";

/** Launcher keys go to the local resolver. Browser links keep their checked URL and any explicit version. */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  const route = fromLauncher(path);
  if (route) return route;
  if (__DEV__ && /^dev\.reslope\.app:\/+state\//.test(path)) return path;
  (initial ? takeFirstLink : takeLink)(path);
  return initial ? "/" : null;
}
