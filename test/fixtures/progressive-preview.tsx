import ProgressivePreview from "@reslope/ui/feed/progressive-preview";
import { useState } from "react";
import { createRoot } from "react-dom/client";

function PreviewPage({ search }: { search: string }) {
  const [removed, setRemoved] = useState(search.includes("removed"));
  const options = new URLSearchParams(search);
  const card = {
    slug: "fixture",
    title: "Preview fixture",
    kind: "single" as const,
    updatedAt: 1_710_000_000_000,
    thumbnailVersion: options.get("thumbnail") ?? undefined,
    takenDownAt: removed ? 1 : null,
  };

  return <>
    <button id="remove" onClick={() => setRemoved(true)}>Take down</button>
    <button id="restore" onClick={() => setRemoved(false)}>Restore</button>
    <a id="leave" href="/next" onClick={event => event.preventDefault()}>Leave</a>
    <ProgressivePreview src="/content" site={card} />
  </>;
}

const root = createRoot(document.getElementById("root")!);
root.render(<PreviewPage search={location.search} />);
