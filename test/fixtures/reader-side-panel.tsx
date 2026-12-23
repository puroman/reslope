import "@reslope/ui/design/tokens.css";
import "../../apps/web/src/base.css";
import "@reslope/ui/reader/reader.css";
import "../../apps/web/src/floating-reader.css";
import { createRef } from "react";
import { createRoot } from "react-dom/client";
import { stageWrapClass, viewerClass } from "../../apps/web/src/reader-frame";
import { ReaderIndicator } from "../../apps/web/src/reader-indicator";
import { ReaderPanel } from "../../apps/web/src/reader-panel";

const nothing = () => {};
createRoot(document.getElementById("root")!).render(<div className={viewerClass} data-floating data-device="desktop" data-reader-data>
  {location.pathname === "/header" ? <header className="reader-header"><button type="button">Share</button></header>
    : <ReaderIndicator toggle={createRef()} slot={nothing} open={nothing} />}
  <div className={stageWrapClass} />
  <ReaderPanel title="Live" closeLabel="Close" close={nothing}><p>Live. This artifact updates itself.</p></ReaderPanel>
</div>);
