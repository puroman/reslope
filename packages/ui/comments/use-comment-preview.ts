import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import type { CommentScope, PreviewKey, PreviewPlace } from "@reslope/contracts/discussions/contracts";
import { canonicalPreviewPath } from "@reslope/contracts/discussions/preview-path";
import { browserRandomId } from "../browser-random-id";
import { useUi } from "../runtime";
import { isSheet } from "../use-phone";
import { createPreview } from "./core/preview";
import { previewAlreadyLoaded, resetPreviewLoad } from "./preview-load";
import { browserClock } from "./use-discussion-feed";

/** The places of the comments in the page that the frame shows. */
export interface CommentPlaces {
  subscribe(listener: () => void): () => void;
  getState(): PreviewPlace[];
  /** The frame that shows the page. */
  frame(): HTMLIFrameElement | null;
}

/** Connects the comments to the page in the preview frame. `scope` keeps its identity while it means the same. */
export function useCommentPreview({ frameRef, scope, generation = 0, packagePaths = false, onKey }: {
  frameRef: RefObject<HTMLIFrameElement | null>; scope: CommentScope;
  /** Changes when the host replaces or reloads the frame. */
  generation?: number | string; packagePaths?: boolean;
  /** A shortcut was pressed in the page. It can imitate one, so nothing on the server may change because of it. */
  onKey?: (key: PreviewKey) => void;
}) {
  const { path: appPath } = useUi();
  const [preview] = useState(() => createPreview(browserClock, browserRandomId));
  const status = useSyncExternalStore(preview.subscribe, preview.getState, preview.getState);
  const pressed = useEffectEvent((key: PreviewKey) => onKey?.(key));
  const lastScope = useRef(scope);
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const close = preview.open({
      scope,
      // The page is sandboxed, so its origin has no name.
      post: message => frame.contentWindow?.postMessage(message, "*"),
      canonical: path => canonicalPreviewPath(path, packagePaths),
      pressed: key => pressed(key),
      covered() {
        const { top, height } = frame.getBoundingClientRect(), page = frame.closest<HTMLElement>("[data-floating]"), bar = page?.querySelector(".reader-header");
        // The sheet with the comment takes the lower half. While someone types in it, the frame ends above it.
        return { top: Math.max(0, Math.round((bar?.getBoundingClientRect().bottom ?? 0) - top)), bottom: isSheet() && page?.dataset.typing === undefined ? Math.round(height / 2) : 0 };
      },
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
  const places = useMemo((): CommentPlaces => ({ ...preview.places, frame: () => frameRef.current }), [preview, frameRef]);
  const current = status.scope === scope;
  return {
    ready: status.ready && current, unavailable: status.unavailable && current, currentFilePath: status.filePath,
    isSelecting: status.selecting, selectedAnchor: status.selected, selectionPosition: status.position,
    locationResult: status.outcome, places,
    navigate, select: preview.select, cancel: preview.cancel,
    locate: preview.locate, setMarkers: preview.showMarkers, setTextSelection: preview.offerWords,
  };
}
