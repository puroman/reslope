import type { bridgeGeometry, Box, Point } from "./geometry";

/**
 * Everything the bridge draws on the page. `revert` keeps the page's own button styles off it. The reader draws the pins
 * over the frame, because they show who commented.
 */
export function bridgeOverlay(flashMs: number, geometry: ReturnType<typeof bridgeGeometry>, view: () => Box) {
  const pink = "#dd287e";
  const layer = document.createElement("div"), highlight = document.createElement("div"), style = document.createElement("style");
  layer.dataset.artifactCommentOverlay = "true";
  layer.style.cssText = "all:revert;position:fixed;inset:0;pointer-events:none;z-index:2147483646;overflow:hidden";
  highlight.style.cssText = `all:revert;position:absolute;border:2px solid ${pink};border-radius:8px;display:none`;
  layer.append(highlight);
  const bubble = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><path d="M7 24l-2 5 7-3c13 4 22-12 12-20C13-3 0 8 5 19z" fill="white" stroke="${pink}" stroke-width="2" stroke-linejoin="round"/><path d="M11 14h10m-5-5v10" stroke="${pink}" stroke-width="2" stroke-linecap="round"/></svg>`;
  // An embedded frame would take the press for itself.
  style.textContent = `html[data-artifact-comment-select],html[data-artifact-comment-select] *{cursor:url("data:image/svg+xml,${encodeURIComponent(bubble)}") 5 29,crosshair!important}html[data-artifact-comment-select] :is(iframe,embed,object){pointer-events:none!important}@keyframes artifact-comment-locate{0%,33.333%{opacity:1}100%{opacity:0}}`;
  function fade(element: HTMLElement) {
    element.style.animation = "none";
    void element.offsetWidth; // An animation starts again only after the page has seen it end.
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) element.style.animation = `artifact-comment-locate ${flashMs}ms linear both`;
  }
  function button(css: string) {
    const element = document.createElement("button"); element.type = "button";
    element.style.cssText = `all:revert;position:absolute;pointer-events:auto;cursor:pointer;${css}`;
    return element;
  }
  function move(element: HTMLElement, left: number, top: number) { element.style.left = `${left}px`; element.style.top = `${top}px`; }

  layer.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); });

  const offer = button("padding:7px 12px;min-height:44px;border:0;border-radius:18px;background:#fff;color:#36502a;font:600 14px system-ui;box-shadow:0 2px 6px #0003;max-width:calc(100vw - 16px)");
  offer.dataset.commentSelection = "true";
  const svg = (tag: string, attributes: Record<string, string>) => {
    const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    return element;
  };
  const icon = svg("svg", { viewBox: "0 0 24 24", width: "16", height: "16", "aria-hidden": "true", style: "vertical-align:-3px;margin-right:6px" }), wording = document.createElement("span");
  icon.append(svg("path", { d: "M21 11.5a8.5 8.5 0 0 1-8.5 8.5 9 9 0 0 1-4-.9L3 21l1.9-5.5a9 9 0 0 1-.9-4A8.5 8.5 0 0 1 12.5 3h.5a8.5 8.5 0 0 1 8 8v.5Z", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linejoin": "round" }));
  offer.append(icon, wording);
  function showOffer(label: string, at: Point) {
    wording.textContent = label;
    if (!offer.isConnected) layer.append(offer);
    const zoomed = window.visualViewport, { width, height } = zoomed ?? view(), left = (zoomed?.offsetLeft ?? 0) + 8, top = (zoomed?.offsetTop ?? 0) + 8;
    move(offer, geometry.clamp(at.x, left, left + width - offer.offsetWidth - 16), geometry.clamp(at.y + 8, top, top + height - offer.offsetHeight - 16));
  }

  return {
    layer, offer, showOffer,
    /** A page may replace its whole document, and our layer with it. */
    mount() { if (!layer.isConnected) document.documentElement.append(layer, style); },
    select(on: boolean) { if (on) document.documentElement.dataset.artifactCommentSelect = "true"; else delete document.documentElement.dataset.artifactCommentSelect; },
    outline(box: Box | null) {
      highlight.style.display = box ? "block" : "none";
      if (box) { move(highlight, box.left, box.top); highlight.style.width = `${box.width}px`; highlight.style.height = `${box.height}px`; }
    },
    /** Starts, or with false ends, the fading outline of a located comment. */
    flash(on: boolean) {
      if (on) fade(highlight); else highlight.style.animation = "none";
    },
  };
}
