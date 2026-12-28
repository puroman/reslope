import { replace, type createBrowserRouter } from "react-router";
import type { ShellPage } from "./presentation";
import type { Load } from "./routes";

let quiet: (() => boolean) | undefined;

/** Loads the list on the screen again without being asked for it. A failure stays unsaid, and nothing changes if `calm` says no once the answer is there. */
export function refreshQuietly(revalidate: () => Promise<void>, calm: () => boolean) {
  quiet = calm;
  return revalidate();
}

/**
 * Keeps the library on the screen when another part of it could not be loaded. The address goes back to the part that is
 * still shown, and `missed` says what "Try again" opens. A refusal keeps nothing: this person may no longer see the list.
 */
export function keepLibrary(load: Load, router: () => ReturnType<typeof createBrowserRouter>): Load {
  let kept: { href: string; page: ShellPage } | undefined;
  return async (request, name, ...route) => {
    const back = kept;
    kept = undefined;
    if (back?.href === request.url) return back.page;
    const calm = name === "home" ? quiet : undefined;
    if (calm) quiet = undefined;
    const page = await load(request, name, ...route) as ShellPage;
    const failed = page.page === "unavailable" && ((page.errorStatus ?? 500) >= 500 || page.errorStatus === 429);
    if (name !== "home" || !failed && !calm || request.signal.aborted) return page;
    const { loaderData, location } = router().state, shown = loaderData.home as ShellPage | undefined;
    if (shown?.page !== "home" || !shown.presentation) return page;
    const { search } = new URL(request.url), { missed } = shown;
    const here = new URL(location.pathname + location.search, window.location.origin).href;
    // In the desktop app a refusal says nothing about the person: the app opens a new session, or puts its own screen above this page.
    const refused = import.meta.env.VITE_DESKTOP && page.page === "home" && !page.presentation;
    if (calm && here === request.url) return failed || refused || page.page === "home" && !calm() ? shown : page;
    if (!failed) return page;
    // Back and forward have changed the address already, so trying again must not add another step.
    const stepped = (missed?.stepped && missed.search === search) || (here !== request.url && window.location.href.replace(/#.*/, "") === request.url);
    const result: ShellPage = { ...shown, missed: { search, stepped } };
    if (here === request.url) return result;
    kept = { href: here, page: result };
    return replace(here + location.hash);
  };
}
