import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import type { CommentScope } from "@reslope/contracts/discussions/contracts";
import { canonicalPreviewPath } from "@reslope/contracts/discussions/preview-path";
import { browserRandomId } from "../browser-random-id";
import { useUi } from "../runtime";
import { createPreview } from "./core/preview";
import { previewAlreadyLoaded, resetPreviewLoad } from "./preview-load";
import { browserClock } from "./use-discussion-feed";

/** Connects the comments to the page in the preview frame. `scope` keeps its identity while it means the same. */
export function useCommentPreview({ frameRef, scope, generation = 0, packagePaths = false }: {
  frameRef: RefObject<HTMLIFrameElement | null>; scope: CommentScope;
  /** Changes when the host replaces or reloads the frame. */
  generation?: number | string; packagePaths?: boolean;
}) {
  const { path: appPath } = useUi();
  const [preview] = useState(() => createPreview(browserClock, browserRandomId));
  const status = useSyncExternalStore(preview.subscribe, preview.getState, preview.getState);
  const lastScope = useRef(scope);
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const close = preview.open({
      scope,
      // The page is sandboxed, so its origin has no name.
      post: message => frame.contentWindow?.postMessage(message, "*"),
      canonical: path => canonicalPreviewPath(path, packagePaths),
      inWindow({ x, y }) {
        const { left, top, width, height } = frame.getBoundingClientRect(), { clientWidth, clientHeight } = frame;
        const inside = (at: number, shown: number, own: number) => Math.max(0, Math.min(shown, at * shown / (own || shown)));
        return { x: left + inside(x, width, clientWidth), y: top + inside(y, height, clientHeight) };
      },
    });
    const listening = new AbortController(), { signal } = listening;
    window.addEventListener("message", event => { if (event.source && event.source === frame.contentWindow) preview.receive(event.data); }, { signal });
    frame.addEventListener("load", () => preview.load(true), { signal });
    // In a frame that stays, the page of the scope before must not answer for this one. The next load does.
    if (lastScope.current === scope) preview.load(previewAlreadyLoaded(frame));
    lastScope.current = scope;
    return () => { listening.abort(); close(); };
  }, [preview, frameRef, scope, generation, packagePaths]);
  /** `waitForLoad`: the page belongs to another version. */
  const navigate = useCallback((url: string, targetPath: string, waitForLoad = false) => {
    const frame = frameRef.current;
    if (!frame) return;
    preview.navigate(waitForLoad ? null : targetPath);
    resetPreviewLoad(frame);
    frame.src = appPath(url);
  }, [preview, frameRef, appPath]);
  const current = status.scope === scope;
  return {
    ready: status.ready && current, unavailable: status.unavailable && current, currentFilePath: status.filePath,
    isSelecting: status.selecting, selectedAnchor: status.selected, selectionPosition: status.position,
    activeThreadId: status.pressed, locationResult: status.outcome,
    navigate, select: preview.select, cancel: preview.cancel, clearActiveThread: preview.release,
    locate: preview.locate, setMarkers: preview.showMarkers, setTextSelection: preview.offerWords,
  };
}
