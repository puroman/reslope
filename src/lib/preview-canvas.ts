import tokens from "@/lib/server-tokens.generated.json" with { type: "json" };
import { keepsPlace } from "@reslope/contracts/page-place";
import { ARTIFACT_CANVAS_FIELD, FRAME_MESSAGES, renewedAddress, topSpace } from "@reslope/contracts/preview-canvas";

export { ARTIFACT_CANVAS_FIELD, canvasColorFromMessage } from "@reslope/contracts/preview-canvas";

/** For the app on Android. On an iPhone the app brings the same text itself. The page asks the system and not the request, because the app keeps copies of its pages. */
export const ANDROID_KEEPS_PLACE = `/Android/.test(navigator.userAgent)&&${keepsPlace}`;
/** For the document viewer in a browser, on whatever is held in the hand and can turn. */
export const TOUCH_KEEPS_PLACE = `matchMedia("(pointer:coarse)").matches&&${keepsPlace}`;

const FOLLOW_READER = `window.addEventListener("message", function (event) {
        if (event.source !== parent || (target !== "*" && event.origin !== target)) return;
        const theme = event.data?.[field];
        if (theme === "light" || theme === "dark") follow(theme);
      });`;
const FOLLOW_SYSTEM = `const dark = matchMedia("(prefers-color-scheme: dark)"), system = function () { follow(dark.matches ? "dark" : "light"); };
      dark.addEventListener("change", system);
      system();`;

/** `forApp`: a phone app says neither light nor dark, and may show the page without one around it. The page then follows the system. */
export function previewCanvasBootstrap(targetOrigin: string, forApp = false): string {
  const target = JSON.stringify(targetOrigin);
  const field = JSON.stringify(ARTIFACT_CANVAS_FIELD);
  return `<script data-artifact-bootstrap>(function () {
    const target = ${target};
    const field = ${field};
    const root = document.documentElement;

    /** What the reader understands. Chrome gives some colors back as written. Read a pixel to get the RGB channels. */
    function pixelColor(color) {
      if (/^rgb/.test(color)) return color;
      try {
        // The pen would stay black.
        if (!CSS.supports("color", color)) return "";
        const pen = document.createElement("canvas").getContext("2d");
        pen.canvas.width = pen.canvas.height = 1;
        pen.fillStyle = color;
        pen.fillRect(0, 0, 1, 1);
        const [red, green, blue, alpha] = pen.getImageData(0, 0, 1, 1).data;
        const channels = [red, green, blue];
        if (alpha !== 255) channels.push((alpha / 255).toFixed(2));
        return (channels.length === 3 ? "rgb" : "rgba") + "(" + channels.join(", ") + ")";
      } catch { return ""; }
    }
    function plain(node) {
      const color = pixelColor(getComputedStyle(node).backgroundColor);
      return /^rgba\\(.*, 0(\\.0+)?\\)$/.test(color) ? "" : color;
    }
    function opaque(color) { return /^rgb\\(/.test(color) && color; }
    /**
     * The first full colour of a gradient, first of one that lets nothing through. Dots and lines do, so with "whole" they do not count.
     * The address of a picture can hold anything, also the text of a gradient.
     */
    function gradient(node, whole) {
      const image = getComputedStyle(node).backgroundImage.replace(/url\\("(?:[^"\\\\]|\\\\.)*"\\)/g, "");
      const layers = Array.from(image.matchAll(/-gradient(\\((?:[^()]|\\((?:[^()]|\\([^()]*\\))*\\))*\\))/g), function ([, inside]) {
        return Array.from(inside.matchAll(/[a-z]+\\([^()]*\\)/g), function ([part]) { return pixelColor(part); }).filter(Boolean);
      });
      return layers.find(function (colors) { return colors.length && colors.every(opaque); })?.[0] || !whole && layers.flat().find(opaque) || "";
    }
    /** Whether it lies on nearly all that a person sees of the page. */
    function covers(node) {
      const { left, right, top, bottom } = node.getBoundingClientRect();
      return Math.min(right, innerWidth) - Math.max(left, 0) >= innerWidth * .9 && Math.min(bottom, innerHeight) - Math.max(top, 0) >= innerHeight * .9;
    }
    function pick() {
      const page = [root, document.body].filter(Boolean);
      try {
        for (const look of [plain, gradient]) for (const node of page) {
          const color = look(node);
          if (color) return color;
        }
        for (const node of document.elementsFromPoint(innerWidth / 2, innerHeight / 2)) {
          const color = covers(node) && (gradient(node, true) || opaque(plain(node)) || gradient(node));
          if (color) return color;
        }
      } catch {}
      // Use RGB instead of hex, which older servers say when they do not know the colour.
      return ${JSON.stringify(tokens.whitePixel)};
    }
    function send() {
      try { parent.postMessage({ [field]: pick() }, target); } catch {}
    }
    let waiting = 0;
    function soon() {
      waiting ||= requestAnimationFrame(function () { waiting = 0; send(); });
    }
    function watchCanvas() {
      try {
        const observer = new MutationObserver(soon);
        const options = { attributes: true, attributeFilter: ["style", "class"] };
        observer.observe(root, options);
        if (document.body) observer.observe(document.body, options);
      } catch {}
    }

    if (${forApp ? "true" : "parent !== window"}) {
      let authoredTheme = root.hasAttribute("data-theme");
      function onAuthoredTheme() {
        authoredTheme = true;
        delete root.dataset.artifactTheme;
        send();
      }
      const themeObserver = new MutationObserver(onAuthoredTheme);
      themeObserver.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
      function follow(theme) {
        if (themeObserver.takeRecords().length) onAuthoredTheme();
        if (authoredTheme || root.dataset.theme === theme) return;
        root.dataset.theme = theme;
        root.dataset.artifactTheme = ""; // A page that publishes itself leaves this theme out.
        // Ignore our own write. An authored write of the same value still takes ownership.
        themeObserver.takeRecords();
        send();
      }
      ${forApp ? FOLLOW_SYSTEM : FOLLOW_READER}
    }

    send();
    document.addEventListener("DOMContentLoaded", function () { watchCanvas(); send(); });
    window.addEventListener("load", send);
    [200, 700, 1600].forEach(function (ms) { setTimeout(send, ms); });
  })();</script>`;
}

/**
 * Runs inside the page, ahead of everything the page brings, so it may use nothing from this file.
 * It waits for an app's own page around the artifact to ask, and changes nothing before.
 */
function followApp(app: string, root: string, names: typeof FRAME_MESSAGES, pixels: typeof topSpace, renewed: typeof renewedAddress) {
  if (parent === window) return;
  const html = document.documentElement, base = document.querySelector("base")!; // the server's, as the page has none yet
  let address = new URL(root, base.href).href, written = base.href;

  // `inside` is the space this page leaves at its top, `above` what the app keeps free above the frame.
  let inside = 0, above = 0, timer = 0;
  let sheet: CSSStyleSheet | undefined, sizes: ResizeObserver | undefined;
  let measured = "", fits = false, moves = true, held: Element | undefined, passing = new Map<Element, { top: number; scrolled: number }>();
  let said: boolean | undefined, tookBack = false;

  // A page can replace the whole list with its own sheets.
  const inUse = () => !!sheet && document.adoptedStyleSheets.includes(sheet);

  function leave(space: number) {
    sheet ??= new CSSStyleSheet();
    if (!inUse()) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    sheet.replaceSync("");
    if (!space) return;
    const { paddingTop, scrollPaddingTop } = getComputedStyle(html), own = (value: string) => parseFloat(value) || 0;
    sheet.replaceSync(`:root{padding-top:${own(paddingTop) + space}px!important;scroll-padding-top:${own(scrollPaddingTop) + space}px!important}`);
  }

  /** Whether the page is no longer than the screen, and whether space at its top moves its content. */
  function measure(page: Element) {
    const size = () => [page.scrollHeight, page.clientHeight, inside, above].join();
    if (size() === measured) return;
    const screen = page.clientHeight + above + 1;
    fits = page.scrollHeight - inside <= screen;
    if (fits || !moves || !measured) {
      const scrolled = page.scrollTop;
      leave(0);
      const plain = page.scrollHeight;
      leave(inside + above);
      moves = page.scrollHeight - plain > inside + above - 2;
      fits = plain <= screen;
      leave(inside);
      if (page.scrollTop !== scrolled) page.scrollTo({ top: scrolled, behavior: "instant" });
    }
    measured = size();
  }

  /** What stays where the clock is while the page scrolls. A sticky element counts once it has kept its place. */
  function atTop(page: Element) {
    const before = passing, scrolled = page.scrollTop;
    passing = new Map();
    for (const y of [1, (inside + above) / 2]) for (const x of [.04, .25, .5, .75, .96]) {
      for (let node = document.elementFromPoint(innerWidth * x, y); node; node = node.parentElement) {
        const { position, zIndex } = getComputedStyle(node);
        if (position === "fixed" && !(Number(zIndex) < 0)) return node;
        if (position !== "sticky") continue;
        const { top } = node.getBoundingClientRect(), last = before.get(node);
        if (last && last.scrolled !== scrolled && Math.abs(last.top - top) < 1) return node;
        passing.set(node, { top, scrolled });
      }
    }
  }

  function look() {
    timer = 0;
    if (document.readyState !== "complete" || !(inside + above)) return;
    const page = document.scrollingElement ?? html;
    if (document.body) sizes?.observe(document.body);
    if (!inUse()) leave(inside);
    measure(page);
    // A header that only slides away for a moment still belongs to the top.
    if (held && !(held.isConnected && held.getClientRects().length && /fixed|sticky/.test(getComputedStyle(held).position))) held = undefined;
    held ??= atTop(page);
    // Each answer gives the page another height, and a page can be short in one and long in the other. So the second yes is the last word.
    const stays = fits || !moves || !!held || !!said && tookBack;
    if (stays === said) return;
    if (said) tookBack = true;
    parent.postMessage({ type: names.stays, stays: said = stays }, app);
  }
  const soon = () => { timer ||= window.setTimeout(look, 100); };

  window.addEventListener("message", event => {
    if (event.source !== parent || event.origin !== app) return;
    const { data } = event;
    if (data?.type === names.address) {
      const next = renewed(data.url, address);
      // A page that changed the element has its own plans.
      if (!next || base.href !== written) return;
      base.href = written = next + written.slice(address.length);
      address = next;
    } else if (data?.type === names.space) {
      const space = pixels(data.inside), outside = pixels(data.above);
      if (space === null || outside === null) return;
      if (space !== inside) leave(space);
      [inside, above] = [space, outside];
      if (!sizes) {
        sizes = new ResizeObserver(soon);
        sizes.observe(html, { box: "border-box" }); // also sees when the space is gone
        // A tap can open or close a dialog over the whole screen, at once or with an animation.
        for (const name of ["load", "resize", "scroll", "click", "transitionend", "animationend"]) window.addEventListener(name, soon, { capture: true, passive: true });
      }
      soon();
    }
  });
}

/** Empty if the server does not know its own address: then the page cannot tell who asks. */
export function previewFrameBootstrap(app: string, root: string): string {
  if (app === "*") return "";
  const args = [...[app, root, FRAME_MESSAGES].map(value => JSON.stringify(value).replaceAll("<", "\\u003c")), topSpace, renewedAddress];
  return `<script data-artifact-bootstrap>(${followApp})(${args.join(",")});</script>`;
}
