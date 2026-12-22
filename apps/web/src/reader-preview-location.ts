const readerParameters = new Set([
  "version", "presentation", "mobile", "panel", "imageCache", "google_docs", "lang", "thread", "e",
  "v", "share", "t", "thumb", "comment-image",
]);

export function previewLocationTarget(target: string, search: string, hash: string): string {
  const [pathname, parameters] = target.split("?", 2);
  const query = new URLSearchParams(parameters);
  for (const [key, value] of new URLSearchParams(search)) {
    if (!key.startsWith("__artifact_") && !readerParameters.has(key)) query.append(key, value);
  }
  const suffix = query.toString();
  return pathname + (suffix ? "?" + suffix : "") + hash;
}

export function bindPreviewLocation(frame: HTMLIFrameElement, target: string) {
  let outerHash = window.location.hash;
  let pendingHash: string | undefined;
  const sendHash = (hash: string) => {
    frame.contentWindow?.postMessage({ type: "artifact:reader-set-fragment", hash }, "*");
  };
  const sync = () => {
    const hash = window.location.hash;
    if (hash === outerHash) return;
    outerHash = hash;
    pendingHash = hash;
    sendHash(hash);
  };
  const receive = (event: MessageEvent) => {
    if (!event.isTrusted || event.source !== frame.contentWindow || event.origin !== "null") return;
    if (event.data?.type !== "artifact:preview-fragment") return;
    const { hash } = event.data;
    if (typeof hash !== "string" || (hash !== "" && !hash.startsWith("#"))) return;
    if (pendingHash !== undefined) {
      if (hash === pendingHash) pendingHash = undefined;
      return;
    }
    if (hash === window.location.hash) return;
    const url = new URL(window.location.href);
    url.hash = hash;
    window.history.replaceState(window.history.state, "", url);
    outerHash = window.location.hash;
  };
  const load = () => {
    if (pendingHash !== undefined) sendHash(pendingHash);
  };
  window.addEventListener("message", receive);
  window.addEventListener("hashchange", sync);
  window.addEventListener("popstate", sync);
  frame.addEventListener("load", load);
  const initial = target + outerHash;
  if (frame.getAttribute("src") !== initial) frame.setAttribute("src", initial);
  return {
    sync,
    dispose() {
      window.removeEventListener("message", receive);
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
      frame.removeEventListener("load", load);
    },
  };
}
