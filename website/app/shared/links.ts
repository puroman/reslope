/* The frames have no server behind them, so every address of the app belongs to its router.
   Some links of the app load a whole page on purpose, such as those of pinned artifacts. Here that would be a page of this site, which has none. */
interface Going extends Event { destination: { url: string; sameDocument: boolean }; navigationType: string; hashChange: boolean; downloadRequest?: string | null }

export function keepLinksInside(publicBase: string, go: (to: string) => void) {
  /** The address in the app, and nothing for one of another site. */
  const inside = (address: string) => {
    if (address.startsWith("/") && !address.startsWith("//")) return address;
    return address === publicBase || address.startsWith(publicBase + "/") ? address.slice(publicBase.length) || "/" : undefined;
  };
  // A file or an answer of the server is no screen. A press on it does nothing.
  const open = (to: string) => { if (!/^\/api\/|^\/(?!s\/)[^?#]*\.\w+(?:[?#]|$)/.test(to)) go(to); };

  // After the app itself: what the router takes is over by then.
  window.addEventListener("click", event => {
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]:not([href^='#'])") : null;
    if (!link || event.defaultPrevented) return;
    const to = inside(link.getAttribute("href")!);
    if (to !== undefined) {
      event.preventDefault();
      if (!link.hasAttribute("download")) open(to);
    } else if (/^https?:/.test(link.protocol) && !link.target) {
      // Another site does not open in a frame.
      link.target = "_blank";
      link.rel = "noopener";
    }
  });

  // What a script opens, such as the library after signing out. Browsers without the Navigation API have only the links.
  const { navigation } = window as unknown as { navigation?: EventTarget };
  navigation?.addEventListener("navigate", event => {
    const { cancelable, destination, navigationType, hashChange, downloadRequest } = event as Going;
    if (!cancelable || destination.sameDocument || hashChange || downloadRequest != null || !["push", "replace"].includes(navigationType)) return;
    const own = location.origin !== "null" && destination.url.startsWith(location.origin + "/") ? destination.url.slice(location.origin.length) : destination.url;
    const to = inside(own);
    if (to === undefined) return;
    event.preventDefault();
    open(to);
  });
}
