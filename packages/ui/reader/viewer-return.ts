/** Where the way back from an artifact leads: earlier pages, newest first, at most one per artifact. */
export type ViewerReturnState = { family: string; trail: string[] };
export type ViewerEntry = { href: string; trail: string[] };

const HANDOFF = "reslope:return-entry";
const HANDOFF_LIFETIME_MS = 30_000;
const LONGEST_TRAIL = 32;
type Handoff = { target: string; trail: string[]; at: number };
let unstored: Handoff | undefined; // when the browser refuses session storage

const pathInMount = (pathname: string, mount: string) => pathname === mount || pathname.startsWith(`${mount}/`) ? pathname.slice(mount.length) || "/" : null;

/** The artifact an address belongs to, whatever version or editor it shows. A notification opens one under an address of its own. */
export function viewerFamily(href: string, mount = ""): string | null {
  const { pathname } = new URL(href, "http://local");
  return /^\/([sv]|notifications)\/[^/]+/.exec(pathInMount(pathname, mount) ?? pathname)?.[0] ?? null;
}

/** An address on this site that a reader may be sent back to, or null. */
export function safeReturn(href: string | null | undefined, current: string, mount = ""): string | null {
  if (!href || !URL.canParse(href, current)) return null;
  const url = new URL(href, current);
  const path = pathInMount(url.pathname, mount);
  if (url.origin !== new URL(current).origin || url.username || url.password || !path) return null;
  if (path.startsWith("//") || /^\/(api|auth|preview|login)(\/|$)/.test(path)) return null;
  const family = viewerFamily(url.href, mount);
  return family && family === viewerFamily(current, mount) ? null : url.pathname + url.search + url.hash;
}

export function returnTrail(values: unknown, current: string, mount = ""): string[] {
  const trail = new Map<string, string>();
  for (const value of Array.isArray(values) ? values.slice(0, LONGEST_TRAIL) : []) {
    const href = typeof value === "string" ? safeReturn(value, current, mount) : null;
    const place = href && (viewerFamily(href, mount) ?? href);
    if (place && !trail.has(place)) trail.set(place, href);
  }
  return [...trail.values()];
}

const continued = ({ href, trail }: ViewerEntry, next: string, mount: string) =>
  returnTrail(viewerFamily(href, mount) === viewerFamily(next, mount) ? trail : [href, ...trail], next, mount);

/** The trail of the page now open: its own from the history entry, else one handed over, else the previous page's. */
export function entryTrail(href: string, state: ViewerReturnState | undefined, handoff: unknown, previous: ViewerEntry | null, mount = ""): string[] {
  if (state?.family === viewerFamily(href, mount)) return returnTrail(state.trail, href, mount);
  if (Array.isArray(handoff)) return returnTrail(handoff, href, mount);
  return previous ? continued(previous, href, mount) : [];
}

/** The trail saved with the open page, if it is this artifact's. */
export function savedTrail(mount = ""): string[] {
  const state = history.state?.artifactViewerReturn as ViewerReturnState | undefined;
  const { href } = window.location;
  return state?.family === viewerFamily(href, mount) ? returnTrail(state.trail, href, mount) : [];
}

/** The last page before the artifacts that were opened one after another, such as a part of the library, as an address inside the app. */
export function lastListing(mount = ""): string {
  const { pathname, search, hash } = new URL(savedTrail(mount).find(href => !viewerFamily(href, mount)) ?? `${mount}/`, "http://local");
  return pathInMount(pathname, mount) + search + hash;
}

/** Hands the trail to the artifact about to open. Going back drops its first step. */
export function prepareViewerNavigation(href: string, returning = false, mount = ""): void {
  const current = window.location.href;
  const target = new URL(href, current).href;
  if (!viewerFamily(target, mount) || !safeReturn(target, new URL(`${mount}/`, current).href, mount)) return;
  const trail = savedTrail(mount);
  const handoff: Handoff = { target, at: Date.now(),
    trail: returning ? returnTrail(trail.slice(1), target, mount) : continued({ href: current, trail }, target, mount) };
  unstored = undefined;
  try { sessionStorage.setItem(HANDOFF, JSON.stringify(handoff)); }
  catch { unstored = handoff; }
}

export function takeViewerHandoff(href: string, mount = ""): string[] | undefined {
  let handoff = unstored;
  try { handoff ??= JSON.parse(sessionStorage.getItem(HANDOFF) ?? "null"); } catch { /* Storage is optional. */ }
  if (!handoff) return;
  const age = Date.now() - handoff.at;
  const fresh = age >= 0 && age < HANDOFF_LIFETIME_MS && Array.isArray(handoff.trail);
  if (fresh && handoff.target !== href) return; // for a page that is still loading
  unstored = undefined;
  try { sessionStorage.removeItem(HANDOFF); } catch { /* Storage is optional. */ }
  return fresh ? returnTrail(handoff.trail, href, mount) : undefined;
}
