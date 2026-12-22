import type { bridgeGeometry, Box, Point } from "./geometry";

export type Pin = { threadId: string; title: string; box: Box; area: Box };

/** Everything the bridge draws on the page. `revert` keeps the page's own button styles off it. */
export function bridgeOverlay(flashMs: number, geometry: ReturnType<typeof bridgeGeometry>, view: () => Box, activate: (threadId: string, position: Point) => void) {
  const SIZE = 26, pink = "#dd287e";
  const layer = document.createElement("div"), highlight = document.createElement("div"), pins = document.createElement("div"), style = document.createElement("style");
  layer.dataset.artifactCommentOverlay = "true";
  layer.style.cssText = "all:revert;position:fixed;inset:0;pointer-events:none;z-index:2147483646;overflow:hidden";
  highlight.style.cssText = `all:revert;position:absolute;border:2px solid ${pink};border-radius:8px;display:none`;
  layer.append(highlight, pins);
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

  type Group = Point & { items: Pin[]; pin: HTMLButtonElement };
  let groups: Group[] = [], menu: { element: HTMLElement; key: string } | null = null, flashed = false;
  const keyOf = (group: Group) => JSON.stringify(group.items.map(item => item.threadId));
  function closeMenu() { menu?.element.remove(); menu = null; }
  const moveMenu = (element: HTMLElement, group: Group) => {
    const { width, height } = view();
    move(element, geometry.clamp(group.x + 30, 8, Math.max(8, width - 240)), geometry.clamp(group.y, 8, Math.max(8, height - 180)));
  };
  function press(pin: HTMLButtonElement) {
    const group = groups.find(item => item.pin === pin);
    if (!group) return;
    const key = keyOf(group), open = menu?.key === key, choose = (item: Pin) => { closeMenu(); activate(item.threadId, { x: group.x + SIZE / 2, y: group.y + SIZE / 2 }); };
    if (group.items.length === 1) return choose(group.items[0]);
    closeMenu();
    if (open) return;
    const element = document.createElement("div");
    element.dataset.commentCluster = "true";
    element.style.cssText = "all:revert;position:absolute;width:220px;max-height:170px;overflow:auto;padding:6px;background:white;color:#171a17;border:1px solid #e3e7e1;border-radius:8px;box-shadow:0 5px 20px #0002;pointer-events:auto";
    group.items.forEach((item, index) => {
      const choice = button("position:static;display:block;width:100%;padding:10px;border:0;background:white;color:#171a17;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap");
      choice.textContent = `${index + 1}. ${item.title}`;
      choice.onclick = () => choose(item);
      element.append(choice);
    });
    element.onkeydown = event => { if (event.key === "Escape") { event.stopPropagation(); closeMenu(); pin.focus(); } };
    menu = { element, key }; moveMenu(element, group);
    layer.append(element);
    element.querySelector("button")!.focus();
  }
  layer.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); });

  /** Pins keep their elements between paints, so a page that never stops changing can still be clicked. */
  function drawPins(items: Pin[], fading?: string) {
    const old = new Map(groups.map(group => [group.items[0].threadId, group.pin]));
    let toFade: HTMLElement | undefined;
    groups = [];
    for (const item of items) {
      const { box, area } = item, right = area.left + area.width, bottom = area.top + area.height;
      if (area.width <= 0 || box.top <= area.top - SIZE || box.top >= bottom || box.left >= right || box.left + box.width <= area.left - SIZE) continue;
      const x = geometry.clamp(Math.min(box.left + box.width, right - SIZE), 0, view().width - SIZE), y = geometry.clamp(box.top, 0, view().height - SIZE);
      const near = groups.find(group => Math.hypot(group.x - x, group.y - y) < SIZE);
      if (near) { near.items.push(item); continue; }
      let pin = old.get(item.threadId);
      if (!pin) {
        const created = pin = button(`background:${pink};color:white;font:600 12px/${SIZE}px system-ui;text-align:center;min-width:${SIZE}px;height:${SIZE}px;border-radius:50%;border:2px solid white;box-shadow:0 1px 4px #0004;padding:0`);
        pin.dataset.commentThread = item.threadId; pin.title = item.title;
        pin.onclick = () => press(created);
      }
      if (fading !== item.threadId) pin.style.animation = "none"; else if (flashed) toFade = pin;
      groups.push({ x, y, items: [item], pin });
    }
    for (const { pin, items, x, y } of groups) {
      const label = items.length > 1 ? String(items.length) : "•";
      if (pin.textContent !== label) pin.textContent = label;
      move(pin, x, y);
      if (!pin.isConnected) pins.append(pin);
    }
    if (toFade) fade(toFade);
    flashed = false;
    for (const pin of old.values()) if (!groups.some(group => group.pin === pin)) pin.remove();
    const group = menu && groups.find(item => keyOf(item) === menu!.key);
    if (group) moveMenu(menu!.element, group); else closeMenu();
  }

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
    layer, offer, drawPins, showOffer, closeMenu,
    /** A page may replace its whole document, and our layer with it. */
    mount() { if (!layer.isConnected) document.documentElement.append(layer, style); },
    select(on: boolean) { if (on) document.documentElement.dataset.artifactCommentSelect = "true"; else delete document.documentElement.dataset.artifactCommentSelect; },
    outline(box: Box | null) {
      highlight.style.display = box ? "block" : "none";
      if (box) { move(highlight, box.left, box.top); highlight.style.width = `${box.width}px`; highlight.style.height = `${box.height}px`; }
    },
    /** Starts, or with false ends, the fading outline of a located comment. */
    flash(on: boolean) {
      flashed = on;
      if (on) fade(highlight); else highlight.style.animation = "none";
    },
  };
}
