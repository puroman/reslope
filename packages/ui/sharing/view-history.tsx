import { Eye, Maximize2, Minimize2 } from "lucide-react";
import { useState } from "react";
import { Button, Dialog } from "../design";
import { useUi } from "../runtime";
import ShareViews from "./share-views";
import "./sharing-surfaces.css";

export function ExpandButton({ expanded, onChange }: { expanded: boolean; onChange: (expanded: boolean) => void }) {
  const { t } = useUi();
  return <Button variant="ghost" size="sm" iconOnly aria-label={t(expanded ? "Collapse" : "Expand")} onClick={() => onChange(!expanded)}>
    {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
  </Button>;
}

/** The reader menu entry for who opened an artifact, with its dialog. */
export default function ViewHistory({ slug }: { slug: string }) {
  const { t, request } = useUi();
  const [expanded, setExpanded] = useState(false);
  return <Dialog title={t("View history")} size={expanded ? "expanded" : "wide"} placement="top"
    onOpenChange={() => setExpanded(false)} headerActions={<ExpandButton expanded={expanded} onChange={setExpanded} />}
    trigger={<Button role="menuitem" variant="menu" className="reader-menu-action"><Eye size={14} /> {t("View history")}</Button>}>
    <div className="share-panel-body"><ShareViews slug={slug} managedRequest={request} /></div>
  </Dialog>;
}
