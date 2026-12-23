/** Runs in the sandboxed document. The parent verifies this frame before accepting updates. */
function fragmentRuntime() {
  if (parent === window) return;
  const hostOrigin = new URL(document.baseURI).origin;
  let lastHash = location.hash;
  const report = (force = false) => {
    const hash = location.hash;
    if (!force && hash === lastHash) return;
    lastHash = hash;
    parent.postMessage({ type: "artifact:preview-fragment", hash }, hostOrigin);
  };
  window.addEventListener("hashchange", () => report());
  window.addEventListener("popstate", () => report());

  for (const method of ["pushState", "replaceState"] as const) {
    const original = history[method];
    history[method] = function (this: History, ...args: Parameters<History[typeof method]>) {
      original.apply(this, args);
      report();
    };
  }
  window.addEventListener("message", event => {
    if (event.source !== parent || event.origin !== hostOrigin || event.data?.type !== "artifact:reader-set-fragment") return;
    const { hash } = event.data;
    if (typeof hash !== "string" || (hash !== "" && !hash.startsWith("#"))) return;
    if (hash === location.hash) {
      report(true);
      return;
    }
    const target = new URL(location.href);
    target.hash = hash;
    location.replace(target.href);
  });
}

export function previewLocationBootstrap(): string {
  return `<script data-artifact-bootstrap>(${fragmentRuntime.toString()})();</script>`;
}
