import "@reslope/ui/design/tokens.css";
import "../../apps/web/src/base.css";
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { ConfirmProvider, LucideProvider, ToastRegion } from "@reslope/ui/design";
import { UiProvider } from "@reslope/ui/runtime";
import SharePanel from "@reslope/ui/sharing/share-panel";
import ViewHistory from "@reslope/ui/sharing/view-history";

const words = (text: string, values?: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (match, key) => String(values?.[key] ?? match));
const domains = ["example.test"];

function Screen() {
  const [anchor, setAnchor] = useState<HTMLElement>(), [listed, setListed] = useState(true);
  return <>
    <h1 tabIndex={-1}>Yours</h1>
    {listed && <button id="share" onClick={event => setAnchor(event.currentTarget)}>Share</button>}
    <ViewHistory slug="demo" />
    {anchor && <SharePanel slug="demo" artifactTitle="Pricing and plans" visibility="private" anchor={anchor}
      refresh={() => { if (location.search === "?filtered") setListed(false); }} onClose={() => setAnchor(undefined)} />}
  </>;
}

createRoot(document.getElementById("root")!).render(<StrictMode>
  <UiProvider t={words} path={path => path} emailDomains={location.search === "?domains" ? domains : undefined}>
    <LucideProvider><ToastRegion><ConfirmProvider><Screen /></ConfirmProvider></ToastRegion></LucideProvider>
  </UiProvider>
</StrictMode>);
