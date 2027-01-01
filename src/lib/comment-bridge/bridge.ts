import type { CommentAnchor, CommentComposerTarget, CommentScope, PreviewCommentCommand, PreviewCommentEvent, PreviewKey, PreviewPlace } from "@reslope/contracts/discussions/contracts";
import type { bridgeAnchors, BridgeOptions, CanonicalPath } from "./anchors";
import type { bridgeGeometry, Box, Point } from "./geometry";
import type { bridgeOverlay } from "./overlay";
import type { bridgeText } from "./text";

/**
 * Runs inside the sandboxed page and talks only to the window that embeds it. The page can see and imitate everything
 * here, so the reader checks each event again and nothing secret is ever sent in.
 */
export function startCommentBridge(options: BridgeOptions, canonicalPath: CanonicalPath, geometryPart: typeof bridgeGeometry, textPart: typeof bridgeText, anchorsPart: typeof bridgeAnchors, overlayPart: typeof bridgeOverlay) {
  const { filePath, parentOrigin, flashMs } = options;
  // Captured before the page runs: a script may declare its own `parent`.
  const reader = window.parent;
  const geometry = geometryPart(), anchors = anchorsPart(options, canonicalPath, geometry, textPart());
  const overlay = overlayPart(geometry, anchors.view, options.comment);

  let channel: { id: string; scope: CommentScope } | null = null;
  let markers: { threadId: string; anchor: CommentAnchor }[] = [], visible = false;
  let selecting = false, hovered: Element | null = null, pressed: Point & { element: Element } | null = null, swallowClick = false;
  let wording = { enabled: false, label: "" }, words: { range: Range; spoken: string } | null = null, pointer: Point | null = null;
  let located: { threadId: string; anchor: CommentAnchor; covered: { top: number; bottom: number }; shown: boolean } | null = null;
  /** The places the reader knows. */
  let reported = "";
  let frame = 0, locateTimer = 0, wordsTimer = 0;

  function emit(event: PreviewCommentEvent["event"]) {
    if (channel) reader.postMessage({ protocol: "artifact-comments", schemaVersion: 1, channelId: channel.id, scope: channel.scope, event }, parentOrigin);
  }
  const schedule = () => { frame ||= requestAnimationFrame(paint); };

  function endLocation() { clearTimeout(locateTimer); located = null; schedule(); }
  function stop() {
    selecting = false; pressed = hovered = null; dropWords(); endLocation();
    overlay.select(false); overlay.outline(null);
  }

  // A page may still be rendering the target, so it has the length of the flash to appear.
  function reveal() {
    const place = anchors.locate(located!.anchor);
    if (!place) return;
    located!.shown = true;
    anchors.reveal(place, located!.covered);
    clearTimeout(locateTimer); locateTimer = window.setTimeout(endLocation, flashMs);
    emit({ type: "located", threadId: located!.threadId, outcome: "exact" });
  }
  function locate(threadId: string, anchor: CommentAnchor, covered = { top: 0, bottom: 0 }) {
    endLocation();
    located = { threadId, anchor, covered, shown: false };
    locateTimer = window.setTimeout(() => { emit({ type: "located", threadId, outcome: "missing" }); endLocation(); }, flashMs);
    reveal();
  }

  /** Tells the reader where the comments are, so that it can draw their pins. */
  function report() {
    const list = [...visible ? markers.filter(item => item.threadId !== located?.threadId) : [], ...located ? [located] : []];
    const places = list.flatMap(({ threadId, anchor }): PreviewPlace[] => {
      const place = anchors.locate(anchor);
      if (!place) return [];
      const box = place.box(), inView = (area: Box) => { const { width, height } = geometry.overlap(box, area); return width >= 0 && height >= 0; };
      // A page may have hundreds of comments, and this runs with every scroll. Only those in the window need a closer look.
      const near = inView(anchors.view()), area = near ? anchors.area(place) : box, seen = near && inView(area);
      // An area that scrolls sideways cuts off what stands beside it.
      const left = seen ? Math.max(box.left, area.left) : box.left, end = area.left + area.width, right = box.left + box.width;
      const [x, y, width, height, edge] = [left, box.top, (seen ? Math.min(right, end) : right) - left, box.height, seen ? Math.min(anchors.edge(place), end) : right].map(Math.round);
      return [{ threadId, x, y, width, height, edge, seen }];
    });
    const next = JSON.stringify(places);
    if (next === reported) return;
    reported = next;
    emit({ type: "places", places });
  }
  function paint() {
    frame = 0;
    if (!channel) return;
    overlay.mount();
    if (located && !located.shown) reveal();
    report();
    if (selecting && !pressed) overlay.outline(hovered && anchors.shown(hovered));
  }

  // Selecting text never takes events from the page. Only our own button sends the selected words.
  function dropWords() { words = null; overlay.offer.remove(); }
  function placeOffer() {
    const box = words?.range.getBoundingClientRect(), { height } = anchors.view();
    if (!box?.width || !box.height || box.top + box.height < 0 || box.top > height) overlay.offer.remove();
    else overlay.showOffer(wording.label, pointer ?? { x: box.left, y: box.top + box.height });
  }
  function offerWords() {
    dropWords();
    const selection = window.getSelection();
    if (!wording.enabled || selecting || !channel || !selection || selection.isCollapsed || selection.rangeCount !== 1) return;
    const range = selection.getRangeAt(0).cloneRange(), spoken = selection.toString();
    if (overlay.layer.contains(range.commonAncestorContainer) || !anchors.captureText(range, spoken)) return;
    words = { range, spoken }; placeOffer();
  }
  const refreshWords = () => { clearTimeout(wordsTimer); wordsTimer = window.setTimeout(offerWords, 80); };
  overlay.offer.onpointerdown = event => event.preventDefault();
  overlay.offer.onkeydown = event => { if (event.key === "Escape") { event.preventDefault(); stop(); } };
  overlay.offer.onclick = () => {
    const anchor = words && anchors.captureText(words.range, words.spoken), { left, bottom } = overlay.offer.getBoundingClientRect();
    stop(); window.getSelection()?.removeAllRanges();
    if (anchor) emit({ type: "text-selected", anchor, position: { x: left, y: bottom } });
  };

  function target(event: MouseEvent) {
    const element = event.target;
    if (!(element instanceof Element) || overlay.layer.contains(element) || element === document.documentElement) return null;
    const canvas = element.closest("[data-comment-text-page]")?.parentElement?.querySelector("canvas[data-comment-page]");
    const inside = (item: Element) => { const box = item.getBoundingClientRect(); return event.clientX >= box.left && event.clientX < box.right && event.clientY >= box.top && event.clientY < box.bottom; };
    return canvas ?? [...element.querySelectorAll("iframe,embed,object")].find(inside) ?? element;
  }
  const take = (event: Event) => { event.preventDefault(); event.stopImmediatePropagation(); };
  document.addEventListener("pointerdown", event => {
    if (!overlay.offer.contains(event.target as Node)) pointer = null;
    swallowClick = false;
    const element = selecting && event.button === 0 ? target(event) : null;
    if (!element) return;
    take(event); swallowClick = true;
    pressed = { element, x: event.clientX, y: event.clientY };
  }, true);
  document.addEventListener("pointermove", event => {
    if (!selecting) return;
    hovered = pressed?.element ?? target(event) ?? hovered;
    if (!hovered) return;
    const shown = anchors.shown(hovered);
    overlay.outline(pressed && anchors.measured(hovered) ? geometry.overlap(geometry.between(pressed, { x: event.clientX, y: event.clientY }), shown) : shown);
  }, true);
  document.addEventListener("pointerup", event => {
    const at = { x: event.clientX, y: event.clientY };
    if (selecting && pressed) {
      take(event);
      const anchor = anchors.capture(pressed.element, pressed, at);
      pressed = null;
      if (anchor) { stop(); emit({ type: "selected", anchor, position: at }); }
    } else if (!overlay.offer.contains(event.target as Node)) {
      pointer = event.pointerType === "mouse" && !window.getSelection()?.isCollapsed ? at : null;
      refreshWords();
    }
  }, true);
  // The finger scrolls the page.
  document.addEventListener("pointercancel", () => { pressed = hovered = null; if (selecting) overlay.outline(null); }, true);
  document.addEventListener("click", event => {
    const pressedAlone = selecting && !swallowClick && event.isTrusted;
    if (selecting || swallowClick) take(event);
    swallowClick = false;
    // Enter and a screen reader press a link or a button without a pointer.
    const element = pressedAlone && target(event);
    if (!element) return;
    const { left, top, width, height } = element.getBoundingClientRect(), at = { x: left + width / 2, y: top + height / 2 }, anchor = anchors.capture(element, at, at);
    if (anchor) { stop(); emit({ type: "selected", anchor, position: at }); }
  }, true);
  document.addEventListener("keydown", event => {
    if (!overlay.offer.contains(event.target as Node)) pointer = null;
    if (selecting && event.key === "Escape") { take(event); stop(); emit({ type: "cancelled" }); }
  }, true);
  // The page goes first: a key that it handles or types stays its own.
  const shortcuts: Record<string, PreviewKey> = { c: "comment", C: "pins", n: "next", p: "previous", r: "reply", Escape: "close" };
  window.addEventListener("keydown", event => {
    const key = shortcuts[event.key], from = event.composedPath()[0];
    if (!key || !event.isTrusted || event.defaultPrevented || event.repeat || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    if (from instanceof Element && (from.closest("input,textarea,select") || (from as HTMLElement).isContentEditable)) return;
    emit({ type: "key", key });
  });
  document.addEventListener("selectionchange", refreshWords);
  document.addEventListener("DOMContentLoaded", () => emit({ type: "ready", filePath }), { once: true });

  const scrolled = () => { pointer = null; if (words) placeOffer(); schedule(); };
  const resized = () => { pointer = null; anchors.changed(); refreshWords(); schedule(); };
  window.addEventListener("scroll", scrolled, true); window.addEventListener("resize", resized);
  window.visualViewport?.addEventListener("scroll", scrolled); window.visualViewport?.addEventListener("resize", resized);
  // Late images, fonts and transitions move targets without changing the DOM.
  for (const type of ["load", "transitionend", "animationend"]) document.addEventListener(type, schedule, true);
  new ResizeObserver(schedule).observe(document.documentElement);
  const relevant = ["id", "class", "style", "contenteditable", "hidden", "aria-hidden"];
  new MutationObserver(records => {
    const changes = records.filter(record => !overlay.layer.contains(record.target));
    if (changes.some(record => record.type !== "attributes" || relevant.includes(record.attributeName!))) anchors.changed();
    if (changes.length) schedule();
  }).observe(document, { childList: true, characterData: true, subtree: true, attributes: true });

  window.addEventListener("message", (event: MessageEvent<PreviewCommentCommand>) => {
    if (event.source !== reader || (parentOrigin !== "*" && event.origin !== parentOrigin)) return;
    const message = event.data;
    try { if (JSON.stringify(message).length > 1024 * 1024) return; } catch { return; }
    if (message?.protocol !== "artifact-comments" || message.schemaVersion !== 1 || typeof message.channelId !== "string" || !/^[0-9a-f-]{36}$/i.test(message.channelId) || !message.scope || !message.command) return;
    const { command } = message;
    if (channel?.id !== message.channelId) {
      // The reader opens a channel for each load with its markers.
      if (command.type !== "markers") return;
      if (channel) { stop(); wording.enabled = visible = false; markers = []; }
      channel = { id: message.channelId, scope: message.scope }; reported = "";
      if (document.readyState !== "loading") emit({ type: "ready", filePath });
    } else if (JSON.stringify(message.scope) !== JSON.stringify(channel.scope)) return;
    overlay.mount();
    if (command.type === "text-selection") { wording = { enabled: command.enabled === true, label: String(command.label).slice(0, 80) }; offerWords(); }
    else if (command.type === "select") { stop(); selecting = true; overlay.select(true); }
    else if (command.type === "cancel") stop();
    else if (command.type === "locate") locate(command.threadId, command.anchor, command.covered);
    else if (command.type === "markers" && Array.isArray(command.markers) && command.markers.length <= 320) {
      if (visible && !command.visible) endLocation();
      markers = command.markers; visible = Boolean(command.visible);
    }
    schedule();
  });

  return (input: unknown): CommentComposerTarget | null => {
    try {
      const element = typeof input === "string" ? document.querySelector(input) : input;
      return element instanceof Element ? anchors.describe(element) : null;
    } catch { return null; }
  };
}
