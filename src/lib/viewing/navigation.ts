import { externalDestination, platformDestination } from "@reslope/contracts/preview-navigation";

/** Runs inside the page, so it may use nothing from this file. The reader checks every message again. `files` is where the files of a package start. */
function watchLinks(mount: string, files: string | null, destination: typeof platformDestination, external: typeof externalDestination) {
  const platform = new URL(document.baseURI).origin, embedded = parent !== window;
  let enabled = false, saves = false;
  if (embedded) {
    window.addEventListener("message", event => {
      if (event.source === parent && event.origin === platform && event.data?.type === "artifact:platform-navigation-enabled") {
        enabled = true;
        saves = event.data.files === true;
      }
    });
    parent.postMessage({ type: "artifact:platform-navigation-ready" }, platform);
  }

  const targetOf = (link: Element) =>
    (link.getAttribute("target") || document.querySelector("base[target]")?.getAttribute("target") || "_self").toLowerCase();

  /** Calls back after the page's own handlers, including when one of them stops the event on its way. */
  function afterPage(event: MouseEvent, act: () => void) {
    const removals: (() => void)[] = [];
    let done = false;
    const last = (current: Event) => {
      if (done || current !== event || (current.currentTarget !== window && !current.cancelBubble)) return;
      done = true;
      act();
    };
    for (const node of event.composedPath()) {
      for (const capture of node === window ? [false] : [true, false]) {
        node.addEventListener(event.type, last, capture);
        removals.push(() => node.removeEventListener(event.type, last, capture));
      }
    }
    setTimeout(() => removals.forEach(remove => remove()), 0);
  }

  // The added <base> makes the browser look for "#part" in the artifact's root. For the length of
  // the click the link names the open document instead; then the page gets its own text back.
  const restores = new Set<() => void>();
  const restoreAll = () => restores.forEach(restore => restore());
  window.addEventListener("popstate", restoreAll, true);
  window.addEventListener("hashchange", restoreAll, true);
  function stayInDocument(link: Element, written: string) {
    const absolute = new URL(written, location.href).href;
    const restore = () => {
      if (restores.delete(restore) && link.getAttribute("href") === absolute) link.setAttribute("href", written);
    };
    restores.add(restore);
    link.setAttribute("href", absolute);
    setTimeout(restore, 0);
  }

  /** Other sites refuse to be framed, and a popup would inherit the sandbox. The reader opens both. */
  function handOver(event: MouseEvent, link: HTMLAnchorElement, modified: boolean) {
    let url, message;
    try { url = new URL(link.href, document.baseURI); } catch { return; }
    if (url.origin !== platform) {
      const outside = external(url.href, platform);
      message = outside && { type: "artifact:external-navigation", url: outside };
    } else if (!url.username && !url.password && (url.pathname === mount || url.pathname.startsWith(mount + "/"))) {
      const path = destination((url.pathname.slice(mount.length) || "/") + url.search + url.hash);
      const newTab = modified || !["_self", "_parent", "_top"].includes(targetOf(link));
      message = path && { type: "artifact:platform-navigation", path, newTab };
    }
    if (!message) return;
    event.preventDefault();
    parent.postMessage(message, platform);
  }

  /** The frame of a package may not start downloads. The reader asks and saves the file. */
  function save(event: MouseEvent, link: HTMLAnchorElement) {
    let path;
    try {
      const url = new URL(link.href, document.baseURI);
      if (url.origin !== platform || !url.pathname.startsWith(files!)) return;
      path = decodeURIComponent(url.pathname.slice(files!.length));
    } catch { return; }
    event.preventDefault();
    parent.postMessage({ type: "artifact:file-download", path }, platform);
  }

  function follow(event: MouseEvent) {
    const middle = event.type === "auxclick";
    if (event.defaultPrevented || event.altKey || event.button !== (middle ? 1 : 0)) return;
    const link = event.composedPath().find((node): node is Element =>
      node instanceof Element && /^(a|area)$/i.test(node.tagName) && node.hasAttribute("href"));
    if (!link) return;
    if (link.hasAttribute("download")) {
      if (saves && files && link instanceof HTMLAnchorElement) afterPage(event, () => { if (!event.defaultPrevented) save(event, link); });
      return;
    }
    const written = link.getAttribute("href")!, modified = middle || event.metaKey || event.ctrlKey || event.shiftKey;
    afterPage(event, () => {
      if (event.defaultPrevented || link.hasAttribute("download")) return;
      if (!modified && /^\s*#/.test(written) && link.getAttribute("href") === written && targetOf(link) === "_self") stayInDocument(link, written);
      else if (embedded && enabled && link instanceof HTMLAnchorElement) handOver(event, link, modified);
    });
  }
  window.addEventListener("click", follow, true);
  window.addEventListener("auxclick", follow, true);
}

export function navigationScript(mount: string, files: string | null = null): string {
  const args = [...[mount, files].map(value => JSON.stringify(value).replaceAll("<", "\\u003c")), platformDestination, externalDestination];
  return `<script data-artifact-bootstrap>(${watchLinks})(${args.join(",")});</script>`;
}
