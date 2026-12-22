import { useState, type ReactNode } from "react";
import { Button, Dialog } from "../design";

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
      {open && <div className="reader-drawer">{children(() => setOpen(false))}</div>}
    </Dialog>
  </>;
}
