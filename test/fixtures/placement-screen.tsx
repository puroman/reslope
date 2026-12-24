import "@reslope/ui/design/tokens.css";
import "../../apps/web/src/base.css";
import "@reslope/ui/reader/reader.css";
import "../../apps/web/src/floating-reader.css";
import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import AnchoredWorkspace, { previewTarget } from "@reslope/ui/comments/anchored-workspace";
import { CommentSession } from "@reslope/ui/comments/session";
import SharedCommentShell from "@reslope/ui/comments/shared-comment-shell";
import { LucideProvider } from "@reslope/ui/design";
import { UiProvider } from "@reslope/ui/runtime";

const comments = { slug: "demo", filePath: "index.html", packagePaths: true, scope: { siteId: "site", versionId: "v2", entry: { kind: "main" as const } } };
const session = {
  auth: { user: { id: "u-ada" }, oidcEnabled: true, loading: false },
  replaceBrowserUrl: (url: string | URL) => window.history.replaceState(window.history.state, "", url),
};
const words = (text: string, values?: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (match, key) => String(values?.[key] ?? match));

/** As the reader does, a new frame shows the version that the discussions ask for. */
function Reader() {
  const frame = useRef<HTMLIFrameElement>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [version, setVersion] = useState<string | null>(null);
  const [covered, setCovered] = useState(false);
  const [turn, setTurn] = useState(0);
  useEffect(() => { Object.assign(window, { reloadFrame: () => setTurn(before => before + 1) }); }, []);
  const key = `${version ?? "v2"} ${turn}`;
  return <div className="fs-viewer" data-floating data-device="desktop">
    <div className="fs-stage-wrap"><div className="fs-stage">
      <iframe key={key} ref={frame} className="fs-frame" title="Preview" sandbox="allow-scripts"
        src={previewTarget("demo", version ?? "v2", "index.html")} />
    </div></div>
    <div className="reader-header" data-tucked={covered || undefined}><div className="reader-engagement" ref={setSlot} /></div>
    <AnchoredWorkspace {...comments} frameRef={frame} floating={{ reveal: () => {}, actionSlot: slot, onCover: setCovered }}
      previewGeneration={key} onPreviewVersionChange={setVersion} />
  </div>;
}

/** "?notification=<id>" opens the page a notification leads to, which keeps one frame. */
function Notification({ id }: { id: string }) {
  return <SharedCommentShell header={null} comments={{ ...comments, initialThreadId: id }}>
    <div className="fs-stage-wrap"><div className="fs-stage">
      <iframe className="fs-frame" title="Preview" sandbox="allow-scripts" src={previewTarget("demo", "v2", "index.html")} />
    </div></div>
  </SharedCommentShell>;
}

const target = new URLSearchParams(window.location.search).get("notification");
createRoot(document.getElementById("root")!).render(<StrictMode><LucideProvider>
  <UiProvider t={words} path={path => path}>
    <CommentSession.Provider value={session}>{target ? <Notification id={target} /> : <Reader />}</CommentSession.Provider>
  </UiProvider>
</LucideProvider></StrictMode>);
