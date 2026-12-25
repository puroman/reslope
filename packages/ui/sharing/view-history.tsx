import { Maximize2, Minimize2 } from "lucide-react";
import { Button } from "../design";
import { useUi } from "../runtime";

export function ExpandButton({ expanded, onChange }: { expanded: boolean; onChange: (expanded: boolean) => void }) {
  const { t } = useUi();
  return <Button variant="ghost" size="sm" iconOnly aria-label={t(expanded ? "Collapse" : "Expand")} onClick={() => onChange(!expanded)}>
    {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
  </Button>;
}
