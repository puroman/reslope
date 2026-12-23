import { Info } from "lucide-react";
import { Button, Popover } from "../design";
import { useUi } from "../runtime";

export default function SharingHelp({ label, children, id, className }: { label: string; children: string; id?: string; className?: string }) {
  const { t } = useUi();
  const name = t("About {setting}", { setting: label });
  return <Popover label={name} side="top" openOnHover
    trigger={<Button iconOnly size="xs" variant="ghost" aria-label={name}><Info size={14} aria-hidden="true" /></Button>}>
    <span id={id} className={className}>{children}</span>
  </Popover>;
}
