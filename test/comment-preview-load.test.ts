import { runInNewContext } from "node:vm";
import { afterEach, expect, it, vi } from "vitest";
import { previewAlreadyLoaded, previewLoadTrackerScript, resetPreviewLoad } from "@reslope/ui/comments/preview-load";

afterEach(() => vi.unstubAllGlobals());

function reader() {
  class Frame extends EventTarget {}
  const host: { __artifactPreviewLoads?: WeakSet<EventTarget> } = {}, document = new EventTarget();
  vi.stubGlobal("window", host);
  const install = () => runInNewContext(previewLoadTrackerScript, { window: host, document, HTMLIFrameElement: Frame });
  const load = (target: EventTarget) => document.dispatchEvent(Object.defineProperty(new Event("load"), "target", { value: target }));
  return { document, host, install, load, frame: () => new Frame() as HTMLIFrameElement };
}

it("only remembers frames that finished loading, including before hydration", () => {
  const { host, install, load, frame } = reader();
  const original = frame();
  expect(previewAlreadyLoaded(original)).toBe(false);
  install();
  load(original);
  const recorded = host.__artifactPreviewLoads;
  install();
  expect(host.__artifactPreviewLoads).toBe(recorded);
  expect(previewAlreadyLoaded(original)).toBe(true);
  expect(previewAlreadyLoaded(frame())).toBe(false);
  resetPreviewLoad(original);
  expect(previewAlreadyLoaded(original)).toBe(false);
});

it("ignores a load coming from a different kind of element", () => {
  const { document, host, install, load } = reader();
  install();
  document.dispatchEvent(new Event("load"));
  expect(host.__artifactPreviewLoads?.has(document)).toBe(false);
  const image = new EventTarget();
  load(image);
  expect(previewAlreadyLoaded(image as HTMLIFrameElement)).toBe(false);
});
