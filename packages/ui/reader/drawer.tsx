import { useState, type ReactNode } from "react";
import { Button, Dialog } from "../design";

/** A line of plain text in a side panel. */
export const drawerNote = "m-0 flex items-center gap-2 text-(--color-text-secondary)";

/** A menu entry that opens a side panel. The content exists only while the panel is open. */
export default function ReaderDrawer({ icon, label, hint, children }: { icon: ReactNode; label: string; hint?: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button variant="menu" className="reader-menu-action" title={hint} onClick={() => setOpen(true)}>{icon} {label}</Button>
    <Dialog title={label} size="drawer" open={open} onOpenChange={(next, details) => {
      // While a question or a download dialog is on top, keys and clicks belong to it.
      if (!next && document.querySelector('dialog[open], [role="alertdialog"]')) details.cancel();
      else setOpen(next);
    }}>
      {open && <div className="reader-drawer -m-1 flex flex-col gap-4 overflow-y-auto p-1">{children(() => setOpen(false))}</div>}
    </Dialog>
  </>;
}
