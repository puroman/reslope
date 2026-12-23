type FrameLoads = Window & { __artifactPreviewLoads?: WeakSet<EventTarget> };
const loads = () => (window as FrameLoads).__artifactPreviewLoads;

/** Notes which frames have loaded. It is sent as source and runs before the bundle, so it can use nothing from this file. */
function noteFrameLoads() {
  const host = window as FrameLoads;
  if (host.__artifactPreviewLoads) return;
  const loaded = host.__artifactPreviewLoads = new WeakSet();
  // A load event does not bubble, but the document can catch it on its way down.
  document.addEventListener("load", ({ target }) => { if (target instanceof HTMLIFrameElement) loaded.add(target); }, true);
}
/** For the head of a page whose HTML already has a preview: the frame can load before React listens to it. */
export const previewLoadTrackerScript = `(${noteFrameLoads.toString()})();`;

export const previewAlreadyLoaded = (frame: HTMLIFrameElement) => loads()?.has(frame) ?? false;
/** The frame is about to load something else. */
export const resetPreviewLoad = (frame: HTMLIFrameElement) => { loads()?.delete(frame); };
