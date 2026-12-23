import React, { useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useCommentPreview } from "@reslope/ui/comments/use-comment-preview";

const publications = {
  current: ".git/report.html",
  history: "node_modules/docs/index.html",
  legacy: "index.html",
};
type Edition = keyof typeof publications;

function Reader() {
  const [edition, show] = useState<Edition>("current");
  const frameRef = useRef<HTMLIFrameElement>(null);
  const scope = useMemo(() => ({ siteId: "trail", versionId: edition, entry: { kind: "main" as const } }), [edition]);
  const preview = useCommentPreview({ scope, frameRef, packagePaths: edition !== "legacy" });
  const anchor = preview.selectedAnchor;
  return <>
    <nav>{(Object.keys(publications) as Edition[]).map(id =>
      <button key={id} id={id} onClick={() => show(id)}>{id}</button>)}</nav>
    <button id="pick" disabled={!preview.ready} onClick={preview.select}>Mark heading</button>
    <button id="return" disabled={!anchor} onClick={() => anchor && preview.locate({ threadId: "route", anchor })}>Find heading</button>
    <output data-file={preview.ready ? preview.currentFilePath : undefined} data-result={preview.locationResult}>
      {JSON.stringify(anchor)}
    </output>
    <iframe title="Route" ref={frameRef} key={edition} sandbox="allow-scripts"
      src={"/api/edition?path=" + encodeURIComponent(publications[edition])} />
  </>;
}

createRoot(document.getElementById("root")!).render(<Reader />);
