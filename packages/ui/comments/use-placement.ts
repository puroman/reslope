import { useEffect, useEffectEvent, useMemo, useRef, useState, type RefObject } from "react";
import type { CommentScope, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { goalOf, nextStep, type Goal, type OlderVersion } from "./core/placement";
import { useCommentPreview } from "./use-comment-preview";

const SLOW = 5000;
/** The version that replaced another one in the preview; null is the current one. `back`: the page to return to. */
interface Visit { older: OlderVersion | null; back: string }

/** Shows the page of a comment in the preview, in the version it was written on, and points at its place. */
export function usePlacement({ frameRef, scope: current, filePath, packagePaths, generation, address }: {
  frameRef: RefObject<HTMLIFrameElement | null>; scope: CommentScope; filePath: string; packagePaths?: boolean;
  /** Changes when the host replaces or reloads the frame. */
  generation?: number | string;
  address: (versionId: string, path: string) => string;
}) {
  const [visit, setVisit] = useState<Visit | null>(null);
  const older = visit?.older ?? null, shown = older?.versionId ?? current.versionId;
  const scope = useMemo(() => ({ ...current, versionId: shown }), [current, shown]);
  const bridge = useCommentPreview({ frameRef, scope, generation, packagePaths: older ? older.packagePaths : packagePaths });
  const { ready, unavailable, navigate, locate } = bridge;
  const entry = older?.entry ?? filePath;
  const [notice, setNotice] = useState<"slow" | "lost" | null>(null);
  /** The latest goal. It stays after its arrival, because the frame of an older version may load again. */
  const goal = useRef<Goal | null>(null);
  const underway = useRef(false);
  const patience = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(patience.current), []);

  /** The page in the preview, or the one it is about to show. */
  function whereabouts() {
    if (ready) return bridge.currentFilePath;
    return goal.current?.opened ? goal.current.path : entry;
  }
  function pursue(next: Goal, onTheWay: boolean) {
    goal.current = next;
    underway.current = onTheWay;
    clearTimeout(patience.current);
    if (onTheWay && next.marker) patience.current = setTimeout(() => setNotice("slow"), SLOW);
  }
  function approach(next: Goal) {
    const step = nextStep(next, { ready, unavailable, filePath: whereabouts() });
    setNotice(step === "lost" && next.marker ? "lost" : null);
    pursue(step === "open" ? { ...next, opened: true } : next, step === "wait" || step === "open");
    if (step === "open") navigate(address(shown, next.path), next.path);
    if (step === "arrived" && next.marker) locate(next.marker);
  }
  const answered = useEffectEvent(() => { if (underway.current) approach(goal.current!); });
  useEffect(() => { if (ready || unavailable) answered(); }, [ready, unavailable]);

  const enter = useEffectEvent(() => {
    const next = goal.current!;
    // The host may replace the frame on the way back to the current version, so its page may need opening once more.
    pursue({ ...next, opened: older !== null }, true);
    navigate(address(shown, next.path), next.path, true);
  });
  // The host only knows the first page of an older version. The current one is in its hands again after the return.
  const reload = older && `${generation} ${address(shown, "")}`;
  useEffect(() => { if (visit) enter(); }, [visit, reload]);

  return {
    bridge, older, shown, notice,
    dismissNotice: () => setNotice(null),
    show(detail: CommentThreadDetail) {
      const { versionId } = detail.space;
      if (versionId === shown) { approach(goalOf(detail, entry)); return; }
      const returns = versionId === current.versionId, preview = detail.originalVersion?.preview;
      // A share shows one version, and an older one may no longer be available.
      if (current.entry.kind !== "main" || (!returns && !preview)) return;
      const next = returns ? null : { ...preview!, versionId };
      const back = older ? visit!.back : whereabouts() ?? filePath;
      goal.current = goalOf(detail, next?.entry ?? filePath);
      setNotice(null);
      setVisit({ older: next, back });
    },
    /** Returns to the current version and the page that was open there. */
    restore() {
      if (!older) return;
      goal.current = { path: visit!.back, marker: null, opened: false };
      setNotice(null);
      setVisit({ ...visit!, older: null });
    },
  };
}
