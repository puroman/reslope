import { PREVIEW_INTERACTION_EVENT, PREVIEW_SCROLL_EVENT } from "@reslope/contracts/browser";
export { PREVIEW_INTERACTION_EVENT, PREVIEW_SCROLL_EVENT };

function interactionRuntime(type: string, scrollType: string) {
  if (parent === window) return;
  const origin = new URL(document.baseURI).origin;
  const onCommentPin = (event: Event) =>
    event.target instanceof Element && event.target.closest("[data-artifact-comment-overlay]");
  const report = (dismissReader: boolean) => parent.postMessage({ type, dismissReader }, origin);
  // Only an actual control activation or edit counts as using the app. A scroll, selection or Escape does not.
  const activity = (event: Event) => {
    if (!event.isTrusted || onCommentPin(event) || document.documentElement.dataset.artifactCommentSelect !== undefined) return;
    if (event.type === "click" && !(event.target instanceof Element && event.target.closest("button, [role=button], canvas, input[type=submit]"))) return;
    parent.postMessage({ type, activity: true }, origin);
  };
  window.addEventListener("input", activity, true);
  window.addEventListener("click", activity, true);
  // A press may be the start of a selection, which the reader can comment on. Only a press that selects nothing dismisses it.
  const hasSelected = () => window.getSelection()?.isCollapsed === false;
  let awaitingTap = false;
  window.addEventListener("pointerdown", event => {
    awaitingTap = false;
    if (onCommentPin(event)) return;
    // While the reader picks a place for a comment, the press belongs to that.
    awaitingTap = event.isPrimary && document.documentElement.dataset.artifactCommentSelect === undefined;
    report(false);
  }, { capture: true, passive: true });
  window.addEventListener("pointercancel", () => { awaitingTap = false; }, { capture: true, passive: true });
  window.addEventListener("click", event => {
    if (!awaitingTap || !event.isTrusted || event.detail === 0) return;
    awaitingTap = false;
    if (!onCommentPin(event) && !hasSelected()) report(true);
  }, { capture: true, passive: true });
  window.addEventListener("keydown", event => {
    if (event.key === "Escape") report(true);
  }, true);
  let lastY = 0, lastDirection = "", queued = false;
  window.addEventListener("scroll", event => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      const scroller = event.target instanceof Element ? event.target : document.scrollingElement;
      const y = scroller ? scroller.scrollTop : window.scrollY;
      if (Math.abs(y - lastY) < 8 && y > 0) return;
      const direction = y <= 0 || y < lastY ? "up" : "down";
      lastY = y;
      if (direction === lastDirection) return;
      lastDirection = direction;
      parent.postMessage({ type: scrollType, direction }, origin);
    });
  }, { capture: true, passive: true });
}

export function previewInteractionBootstrap(): string {
  return `<script data-artifact-bootstrap>(${interactionRuntime.toString()})(${JSON.stringify(PREVIEW_INTERACTION_EVENT)},${JSON.stringify(PREVIEW_SCROLL_EVENT)});</script>`;
}
