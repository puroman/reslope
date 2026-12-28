import { useEffect, useRef, useSyncExternalStore } from "react";
import { entryTrail, prepareViewerNavigation, returnTrail, savedTrail, takeViewerHandoff, viewerFamily, type ViewerEntry } from "./viewer-return";

const TRAIL_CHANGED = "reslope:return-changed", LISTING = "reslope:last-listing";

/** The page of this tab that was no artifact, for an artifact that arrives without a way back, such as by a link from another app. */
function lastPlace(shown: string | null, mount: string): string[] {
  try {
    if (shown === null) return returnTrail([sessionStorage.getItem(LISTING)], window.location.href, mount);
    sessionStorage.setItem(LISTING, shown);
  } catch { /* Storage is optional. */ }
  return [];
}

/** Keeps the way back in each history entry, and hands it to whichever artifact a link opens. */
export function useViewerNavigation(entry: string | object, mount: string) {
  const previous = useRef<ViewerEntry | null>(null);
  useEffect(() => {
    const arrive = () => {
      const { href } = window.location;
      const family = viewerFamily(href, mount);
      const handoff = takeViewerHandoff(href, mount);
      const known = family ? entryTrail(href, history.state?.artifactViewerReturn, handoff, previous.current, mount) : [];
      const trail = known.length ? known : lastPlace(family ? null : href, mount);
      if (family) history.replaceState({ ...history.state, artifactViewerReturn: { family, trail }, artifactReturnTo: trail[0] ?? null }, "");
      previous.current = { href, trail };
      window.dispatchEvent(new Event(TRAIL_CHANGED));
    };
    arrive();
    window.addEventListener("popstate", arrive);
    window.addEventListener("hashchange", arrive);
    return () => { window.removeEventListener("popstate", arrive); window.removeEventListener("hashchange", arrive); };
  }, [entry, mount]);
  useEffect(() => {
    const leave = (event: MouseEvent) => {
      const link = event.target instanceof Element && event.target.closest("a[href]");
      if (link instanceof HTMLAnchorElement && event.button <= 1 && !link.hasAttribute("download")) {
        prepareViewerNavigation(link.href, link.hasAttribute("data-viewer-return"), mount);
      }
    };
    document.addEventListener("click", leave, true);
    document.addEventListener("auxclick", leave, true);
    return () => { document.removeEventListener("click", leave, true); document.removeEventListener("auxclick", leave, true); };
  }, [mount]);
}

const onTrailChange = (notify: () => void) => {
  window.addEventListener(TRAIL_CHANGED, notify);
  return () => window.removeEventListener(TRAIL_CHANGED, notify);
};

export function useViewerReturnHref(mount: string): string {
  const home = `${mount}/`;
  return useSyncExternalStore(onTrailChange, () => savedTrail(mount)[0] ?? home, () => home);
}
