import type { CommentAnchor, CommentComposerTarget } from "@reslope/contracts/discussions/contracts";
import type { CommentLook } from "./overlay";
import type { bridgeGeometry, Box, Point } from "./geometry";
import type { bridgeText, Quote } from "./text";

export type BridgeOptions = { comment: CommentLook; filePath: string; parentOrigin: string; documentMode: boolean; flashMs: number; previewRoot?: string; packagePaths: boolean };
export type CanonicalPath = (input: string, packagePaths?: boolean) => string | null;
export type Place = { element: Element; box: () => Box };

/** Turns places on the page into stored anchors and finds stored anchors on the page. It never guesses a position. */
export function bridgeAnchors(options: BridgeOptions, canonicalPath: CanonicalPath, geometry: ReturnType<typeof bridgeGeometry>, text: ReturnType<typeof bridgeText>) {
  const { filePath, previewRoot, packagePaths } = options;
  // Captured before the page runs: scripts often declare their own `innerWidth`.
  const size = (name: "innerWidth" | "innerHeight") => { const { get } = Object.getOwnPropertyDescriptor(window, name)!; return () => get!.call(window) as number; };
  const width = size("innerWidth"), height = size("innerHeight");
  const view = (): Box => ({ left: 0, top: 0, width: width(), height: height() });
  const wholeFile = () => options.documentMode || Boolean(document.querySelector("#doc-config,meta[name='artifact-document']"));

  const pageOf = (element: Element) => element instanceof HTMLCanvasElement && Number(element.dataset.commentPage) ? canonicalPath(element.dataset.commentFile ?? "", packagePaths) : null;
  function imageOf(element: Element) {
    if (!(element instanceof HTMLImageElement)) return null;
    try {
      const url = new URL(element.currentSrc || element.src), base = new URL(previewRoot || document.baseURI, document.baseURI);
      return url.origin === base.origin && url.pathname.startsWith(base.pathname) ? canonicalPath(decodeURIComponent(url.pathname.slice(base.pathname.length)), packagePaths) : null;
    } catch { return null; }
  }
  const measured = (element: Element) => Boolean(pageOf(element) || imageOf(element));
  const angle = (element: Element) => Number((element as HTMLElement).dataset.commentRotation) || 0;
  function bounds(element: Element): Box {
    const outer = element.getBoundingClientRect();
    if (!(element instanceof HTMLImageElement) || !element.offsetWidth || !element.offsetHeight) return outer;
    const css = getComputedStyle(element), edge = (side: "Left" | "Right" | "Top" | "Bottom") => parseFloat(css[`border${side}Width`]) + parseFloat(css[`padding${side}`]);
    const inner = { left: edge("Left"), top: edge("Top"), width: element.offsetWidth - edge("Left") - edge("Right"), height: element.offsetHeight - edge("Top") - edge("Bottom") };
    const box = geometry.picture(inner, { width: element.naturalWidth, height: element.naturalHeight }, css.objectFit, css.objectPosition);
    // A transform scales the rectangle on screen but not the computed lengths.
    const across = outer.width / element.offsetWidth, down = outer.height / element.offsetHeight;
    return { left: outer.left + box.left * across, top: outer.top + box.top * down, width: box.width * across, height: box.height * down };
  }
  const shown = (element: Element) => geometry.overlap(bounds(element), element.getBoundingClientRect());

  function selector(element: Element) {
    let path = "", node: Element | null = element;
    for (; node && node !== document.documentElement && path.length < 1800; node = node.parentElement) {
      let position = 1;
      for (let other = node.previousElementSibling; other; other = other.previousElementSibling) if (other.localName === node.localName && other.namespaceURI === node.namespaceURI) position++;
      path = `>${CSS.escape(node.localName)}:nth-of-type(${position})${path}`;
    }
    return node === document.documentElement ? `html${path}` : path.slice(1);
  }
  function describe(element: Element, quote: Quote = { exact: text.excerpt(element) }): CommentComposerTarget {
    const box = element.getBoundingClientRect(), root = document.documentElement, origin = root.getBoundingClientRect();
    const across = Math.max(root.scrollWidth, width()), down = Math.max(root.scrollHeight, height());
    const x = Math.max(0, (box.left - origin.left) / across), y = Math.max(0, (box.top - origin.top) / down);
    const rect = { x, y, width: Math.min(box.width / across, 1 - x), height: Math.min(box.height / down, 1 - y) };
    return { schemaVersion: 1, kind: "html", selector: selector(element), ...(quote.exact ? { quote } : {}),
      ...(rect.width > 0 && rect.height > 0 ? { rect } : {}), viewport: { width: width(), height: height() } };
  }
  function capture(element: Element, start: Point, end: Point): CommentAnchor | null {
    const pdf = pageOf(element), file = pdf ?? imageOf(element);
    if (file) {
      const region = geometry.region(start, end, bounds(element), shown(element), angle(element));
      return region && (pdf ? { schemaVersion: 1, kind: "pdf", filePath: file, page: Number((element as HTMLElement).dataset.commentPage), region } : { schemaVersion: 1, kind: "image", filePath: file, region });
    }
    return wholeFile() ? { schemaVersion: 1, kind: "document", filePath } : { ...describe(element), filePath };
  }
  function captureText(range: Range, words: string): CommentAnchor | null {
    const elementOf = (node: Node) => node instanceof Element ? node : node.parentElement;
    const layer = elementOf(range.startContainer)?.closest("[data-comment-text-page]");
    if (layer) {
      const canvas = layer.parentElement?.querySelector("canvas[data-comment-page]"), exact = words.replace(/\s+/g, " ").trim();
      if (!canvas || !exact || elementOf(range.endContainer)?.closest("[data-comment-text-page]") !== layer) return null;
      const box = geometry.overlap(range.getBoundingClientRect(), shown(canvas));
      const anchor = capture(canvas, { x: box.left, y: box.top }, { x: box.left + box.width, y: box.top + box.height });
      return anchor?.kind === "pdf" ? { ...anchor, quote: text.shorten(exact) } : null;
    }
    const element = elementOf(range.commonAncestorContainer);
    if (!element || element === document.documentElement || wholeFile()) return null;
    const quote = text.quote(element, range);
    return quote && { ...describe(element, quote), filePath };
  }

  // Reading text is slow, so found targets are kept until the page changes.
  const found = new Map<string, Place | null>();
  function findHtml(anchor: Extract<CommentAnchor, { kind: "html" }>): Place | null {
    let element: Element | null = null;
    try { element = document.querySelector(anchor.selector); } catch { /* A stored selector is untrusted data. */ }
    if (!element) return null;
    const { quote } = anchor, target = element;
    if (quote && (quote.prefix !== undefined || quote.suffix !== undefined)) {
      const range = text.find(target, quote);
      return range && { element: range.startContainer.parentElement!, box: () => range.getBoundingClientRect() };
    }
    return !quote || text.contains(target, quote.exact) ? { element: target, box: () => target.getBoundingClientRect() } : null;
  }
  function locate(anchor: CommentAnchor): Place | null {
    const visible = (element: Element) => element.checkVisibility({ visibilityProperty: true });
    if (anchor.kind === "document") return null;
    if (anchor.kind === "html") {
      if (anchor.filePath !== filePath) return null;
      const key = JSON.stringify([anchor.selector, anchor.quote]);
      let place = found.get(key);
      if (place === undefined) {
        place = findHtml(anchor);
        // Only our own positional selectors: any attribute can change what another selector matches.
        if (found.size < 400 && /^(html>)?((\w|-|\\.)+:nth-of-type\(\d+\)>?)+$/.test(anchor.selector)) found.set(key, place);
      }
      return place && visible(place.element) ? place : null;
    }
    const candidates = anchor.kind === "pdf" ? [...document.querySelectorAll<HTMLCanvasElement>("canvas[data-comment-page]")].filter(item => Number(item.dataset.commentPage) === anchor.page) : [...document.images];
    const element = candidates.find(item => (anchor.kind === "pdf" ? pageOf(item) : imageOf(item)) === anchor.filePath && visible(item) && item.getBoundingClientRect().width > 0);
    return element ? { element, box: () => geometry.project(anchor.region, bounds(element), angle(element)) } : null;
  }

  /** The part of the window in which the target can be seen: scrolling ancestors cut it off. */
  function area(place: Place): Box {
    let seen = view();
    for (let node: Element | null = place.element; node && node !== document.body && node !== document.documentElement;) {
      const css = getComputedStyle(node);
      if (node !== place.element && css.overflow !== "visible") seen = geometry.overlap(seen, node.getBoundingClientRect());
      if (css.position === "fixed") break;
      node = css.position === "absolute" ? (node as HTMLElement).offsetParent : node.parentElement;
    }
    return seen;
  }
  /** The right edge of the block of text around a place, where a pin covers no words. */
  function edge(place: Place) {
    let block = place.element;
    while (block.parentElement && block.parentElement !== document.documentElement && /^(inline|table-|ruby|contents)/.test(getComputedStyle(block).display)) block = block.parentElement;
    const { right } = block.getBoundingClientRect(), { left, width } = place.box();
    return Math.max(right, left + width);
  }
  /** Scrolls a place into view, and leaves the page alone when the reader can see it already. `covered`: what lies over the window. */
  function reveal(place: Place, covered: { top: number; bottom: number }) {
    const bring = (scroller: Element | Window, frame: Box, behavior: ScrollBehavior) => {
      const box = place.box(), needed = Math.min(box.height, 24);
      const outside = box.top < frame.top || box.top + needed > frame.top + frame.height;
      const aside = box.left + box.width <= frame.left || box.left >= frame.left + frame.width;
      if (outside || aside) scroller.scrollBy({ top: outside ? box.top - frame.top - frame.height / 3 : 0, left: aside ? box.left - frame.left - frame.width / 3 : 0, behavior });
    };
    // The window only knows where the place is once everything inside it has moved.
    for (let node = place.element.parentElement; node && node !== document.scrollingElement; node = node.parentElement) bring(node, node.getBoundingClientRect(), "instant");
    bring(window, { left: 0, top: covered.top, width: width(), height: Math.max(0, height() - covered.top - covered.bottom) },
      matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth");
  }

  return { view, bounds, shown, measured, capture, captureText, locate, area, edge, reveal, changed: () => found.clear(),
    describe: (element: Element) => options.documentMode || !document.body?.contains(element) || element.closest(text.excluded) ? null : describe(element) };
}
