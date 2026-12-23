import { useState } from "react";
import { createRoot } from "react-dom/client";
import ConfirmDialog from "@reslope/ui/confirm-dialog";
import { Button } from "@reslope/ui/design";
import { Tooltip } from "@reslope/ui/primitives/tooltip";

type FeedView = "grid" | "feed" | "list";
function ViewGroup({ view, setView }: { view: FeedView; setView: (view: FeedView) => void }) {
  return <div className="segmented" role="group" aria-label="View">
    {([["grid", "Grid view", "Grid"], ["feed", "Feed view", "Feed"], ["list", "List view", "Table"]] as const).map(([id, label, text]) =>
      <Tooltip key={id} label={label}><button type="button" aria-pressed={view === id} onClick={() => setView(id)}>{text}</button></Tooltip>)}
  </div>;
}

function Fixture() {
  const [view, setView] = useState<FeedView>("grid");
  const [confirm, setConfirm] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [fail, setFail] = useState(true);
  return <>
    <input id="start" aria-label="Start" />
    <ViewGroup view={view} setView={setView} />
    <Button id="open" onClick={() => setConfirm(true)}>Delete…</Button>
    <output id="log">{log.join(",")}</output>
    {confirm && <ConfirmDialog danger title="Delete site?" body="Readers lose access." confirmLabel="Delete site"
      onConfirm={async () => { if (fail) { setFail(false); throw new Error("Network down"); } setLog(l => [...l, "confirmed"]); }}
      onClose={() => { setLog(l => [...l, "closed"]); setConfirm(false); }}
      onDismiss={() => { setLog(l => [...l, "dismissed"]); setConfirm(false); }} />}
  </>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
