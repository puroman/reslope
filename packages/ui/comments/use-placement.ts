import { useEffect, useEffectEvent, useMemo, useRef, useState, type RefObject } from "react";
import type { CommentScope, CommentThreadDetail, PreviewKey } from "@reslope/contracts/discussions/contracts";
import { carries, goalOf, nextStep, type Goal, type OlderVersion } from "./core/placement";
import { useCommentPreview } from "./use-comment-preview";

const SLOW = 5000;
/** The version that replaced another one in the preview; null is the current one. `back`: the page to return to. */
interface Visit { older: OlderVersion | null; back: string }

/**
 * Shows the page of a comment in the preview and points at its place. A comment on another version is looked up in the one
 * on screen; the reader opens the original on request.
 */
export function usePlacement({ frameRef, scope: current, filePath, packagePaths = false, generation, address, exists, onKey }: {
  frameRef: RefObject<HTMLIFrameElement | null>; scope: CommentScope; filePath: string; packagePaths?: boolean;
  /** Changes when the host replaces or reloads the frame. */
  generation?: number | string;
  address: (versionId: string, path: string) => string;
  /** Whether the preview has a file at this address. */
  exists: (address: string) => Promise<boolean>;
  onKey?: (key: PreviewKey) => void;
}) {
  const [visit, setVisit] = useState<Visit | null>(null);
  const older = visit?.older ?? null, shown = older?.versionId ?? current.versionId;
  const scope = useMemo(() => ({ ...current, versionId: shown }), [current, shown]);
  const newest = { entry: filePath, packagePaths }, version = older ?? newest, { entry } = version;
  const bridge = useCommentPreview({ frameRef, scope, generation, packagePaths: version.packagePaths, onKey });
  const { ready, unavailable, navigate, locate } = bridge;
  const [notice, setNotice] = useState<"slow" | "lost" | null>(null);
  /** The comment is from another version than the one on screen. */
  const [carried, setCarried] = useState(false);
  const latest = useRef(0);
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
    // The page may be on its way for the comment before.
    const opened = next.opened || step === "open" || step === "wait" && goal.current?.path === next.path && goal.current.opened;
    pursue({ ...next, opened }, step === "wait" || step === "open");
    if (step === "open") navigate(address(shown, next.path), next.path);
    if (step === "arrived" && next.marker) locate(next.marker);
  }
  const approachNow = useRef(approach);
  useEffect(() => { approachNow.current = approach; });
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

  /** Forgets the last goal, so that a frame that loads again does not go back to it. */
  function stay() { pursue({ path: whereabouts() ?? entry, marker: null, opened: true }, false); }
  /** Looks for a comment on another version in the page on screen, or in its own page when this version has one. */
  async function carry(detail: CommentThreadDetail) {
    const next = goalOf(detail, version), turn = latest.current;
    setNotice(null);
    if (!next.marker) { stay(); return; }
    if (!carries(next.marker.anchor)) { stay(); setNotice("lost"); return; }
    const found = next.path === whereabouts() || await exists(address(shown, next.path));
    if (turn !== latest.current) return;
    if (found) approachNow.current(next); else { stay(); setNotice("lost"); }
  }

  return {
    bridge, older, shown, notice, carried,
    dismissNotice: () => setNotice(null),
    show(detail: CommentThreadDetail) {
      const { versionId } = detail.space, other = versionId !== (older ? current.versionId : shown);
      latest.current++;
      setCarried(versionId !== shown && other);
      if (versionId === shown) approach(goalOf(detail, version));
      // A share shows one version.
      else if (current.entry.kind !== "main") return;
      else if (!older) void carry(detail);
      else {
        const next = goalOf(detail, newest), here = !other || (next.path === visit!.back && next.marker !== null && carries(next.marker.anchor));
        goal.current = here ? next : { path: visit!.back, marker: null, opened: false };
        setNotice(here || detail.thread.anchor.kind === "document" ? null : "lost");
        setVisit({ ...visit!, older: null });
      }
    },
    /** Opens the version that a comment was written on. */
    showOriginal(detail: CommentThreadDetail) {
      const preview = detail.originalVersion?.preview, { versionId } = detail.space;
      // An older version may no longer be available.
      if (versionId === shown || current.entry.kind !== "main" || !preview) return;
      latest.current++;
      const next = versionId === current.versionId ? null : { ...preview, versionId }, back = older ? visit!.back : whereabouts() ?? filePath;
      goal.current = goalOf(detail, next ?? newest);
      setCarried(false);
      setNotice(null);
      setVisit({ older: next, back });
    },
    /** Returns to the current version and the page that was open there. */
    restore() {
      if (!older) return;
      goal.current = { path: visit!.back, marker: null, opened: false };
      setNotice(null);
      setCarried(false);
      setVisit({ ...visit!, older: null });
    },
  };
}
