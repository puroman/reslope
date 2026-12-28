import "@reslope/ui/design/tokens.css";
import "../../apps/web/src/base.css";
import "@reslope/ui/reader/reader.css";
import "../../apps/web/src/floating-reader.css";
import { StrictMode, useEffect, useMemo, useRef, useState } from "react";
import type { CommentAnchor } from "@reslope/contracts/discussions/contracts";
import { createRoot } from "react-dom/client";
import { CommentWorkspace } from "@reslope/ui/comments/comment-workspace";
import { CommentSession } from "@reslope/ui/comments/session";
import { CommentToastProvider } from "@reslope/ui/comments/comment-toast";
import { LucideProvider } from "@reslope/ui/design";
import { useArtifactRefresh } from "@reslope/ui/reader/artifact-refresh";
import { UiProvider } from "@reslope/ui/runtime";
import { ReaderGroup } from "../../apps/web/src/reader-group";

/** "?share" opens the page of a share link. */
const shared = new URLSearchParams(window.location.search).has("share");
const scopeOf = (versionId: string) => ({ siteId: "site", versionId, entry: shared ? { kind: "share" as const, shareId: "s1" } : { kind: "main" as const } });
/** "?pinned" names the version in the address, so a newer one does not take its place. */
const pinned = new URLSearchParams(window.location.search).has("pinned");
const closed = (now: boolean) => { document.documentElement.dataset.closed = String(now); };
const guest = new URLSearchParams(window.location.search).has("guest");
const session = {
  auth: { user: guest ? null : { id: "u-ada" }, oidcEnabled: true, loading: false },
  replaceBrowserUrl: (url: string | URL) => window.history.replaceState(window.history.state, "", url),
};
const words = (text: string, values?: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (match, key) => String(values?.[key] ?? match));

/** "?select" adds the choice of a position, which the preview normally offers. */
const selectable = new URLSearchParams(window.location.search).has("select");
/** "?dot" adds the reader's dot, which shows the news. */
const dotted = new URLSearchParams(window.location.search).has("dot");

function Screen() {
  const [actionSlot, setActionSlot] = useState<HTMLElement | null>(null);
  const [indicatorSlot, setIndicatorSlot] = useState<HTMLElement | null>(null);
  const dot = useRef<HTMLButtonElement>(null);
  const [selecting, setSelecting] = useState(false);
  const [anchor, setAnchor] = useState<CommentAnchor | null>(null);
  const [version, setVersion] = useState("v2");
  useArtifactRefresh(() => setVersion("v3"));
  const [, redraw] = useState(0);
  // React gives this the priority of an answer from the server, not that of a key.
  useEffect(() => {
    const again = () => redraw(turn => turn + 1);
    window.addEventListener("redraw", again);
    return () => window.removeEventListener("redraw", again);
  }, []);
  useEffect(() => { Object.assign(window, { pick: (next: CommentAnchor) => { setAnchor(next); setSelecting(false); } }); }, []);
  return <div className="fs-viewer" data-floating data-device="desktop">
    <div className="reader-engagement flex fixed top-2 left-1/2 -translate-x-1/2 z-(--layer-header)" ref={setActionSlot} />
    <CommentWorkspace key={version} slug="demo" scope={useMemo(() => scopeOf(version), [version])} filePath="index.html" latest={!pinned} onClosed={closed}
      {...selectable && { selectionActive: selecting, selectedAnchor: anchor, onStartSelection: () => setSelecting(true),
        onCancelSelection: () => { setSelecting(false); setAnchor(null); } }}
      floating={{ reveal: () => {}, actionSlot, indicatorSlot, compare: () => {} }} onLocateThread={() => {}}
      onMarkersChange={markers => { document.documentElement.dataset.markers = String(markers.length); }} />
    {dotted && <ReaderGroup stage="rest" toggle={dot} slot={setIndicatorSlot} onToggle={() => {}} />}
  </div>;
}

/** Lets a test leave the page of the artifact and come back without a reload. */
function Site() {
  const [here, setHere] = useState(true);
  useEffect(() => { Object.assign(window, { visit: setHere }); }, []);
  return here && <Screen />;
}

createRoot(document.getElementById("root")!).render(<StrictMode><LucideProvider>
  <UiProvider t={words} path={path => path}>
    <CommentSession.Provider value={session}>
      <CommentToastProvider><Site /></CommentToastProvider>
    </CommentSession.Provider>
  </UiProvider>
</LucideProvider></StrictMode>);
