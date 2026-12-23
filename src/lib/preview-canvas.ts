import { ARTIFACT_CANVAS_FIELD } from "@reslope/contracts/preview-canvas";

export { ARTIFACT_CANVAS_FIELD, canvasColorFromMessage } from "@reslope/contracts/preview-canvas";

export function previewCanvasBootstrap(targetOrigin: string): string {
  const target = JSON.stringify(targetOrigin);
  const field = JSON.stringify(ARTIFACT_CANVAS_FIELD);
  return `<script data-artifact-bootstrap>(function () {
    const target = ${target};
    const field = ${field};
    const root = document.documentElement;

    function usable(color) {
      return color && color !== "transparent" && color !== "rgba(0, 0, 0, 0)" && color !== "rgba(0,0,0,0)";
    }
    function pick() {
      for (const node of [root, document.body]) {
        if (!node) continue;
        try {
          const color = getComputedStyle(node).backgroundColor;
          if (usable(color)) return color;
        } catch {}
      }
      return "#ffffff";
    }
    function send() {
      try { parent.postMessage({ [field]: pick() }, target); } catch {}
    }
    function watchCanvas() {
      try {
        const observer = new MutationObserver(send);
        const options = { attributes: true, attributeFilter: ["style", "class"] };
        observer.observe(root, options);
        if (document.body) observer.observe(document.body, options);
      } catch {}
    }

    if (parent !== window) {
      let authoredTheme = root.hasAttribute("data-theme");
      function onAuthoredTheme() {
        authoredTheme = true;
        send();
      }
      const themeObserver = new MutationObserver(onAuthoredTheme);
      themeObserver.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
      window.addEventListener("message", function (event) {
        if (event.source !== parent || (target !== "*" && event.origin !== target)) return;
        const theme = event.data?.[field];
        if (theme !== "light" && theme !== "dark") return;
        if (themeObserver.takeRecords().length) onAuthoredTheme();
        if (authoredTheme || root.dataset.theme === theme) return;
        root.dataset.theme = theme;
        // Ignore our own write. An authored write of the same value still takes ownership.
        themeObserver.takeRecords();
        send();
      });
    }

    send();
    document.addEventListener("DOMContentLoaded", function () { watchCanvas(); send(); });
    window.addEventListener("load", send);
    [200, 700, 1600].forEach(function (ms) { setTimeout(send, ms); });
  })();</script>`;
}
