import { ArrowRight, Loader2 } from "lucide-react";
import { useRef, useState } from "react";
import { Banner, Button, Dialog } from "../design";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { box, hint, pair } from "./classes";

export type SettingChange = [label: string, before: string, after: string];

/** Shows what a change does to an existing link and waits for a second confirmation. */
export default function ShareSaveDialog({ title, label, changes, notes, confirmLabel, cancelLabel, busy, error, onConfirm, onClose }: {
  title: string; label: string; changes: SettingChange[]; notes: string[]; confirmLabel: string; cancelLabel: string;
  busy: boolean; error: string | null; onConfirm: () => void; onClose: () => void;
}) {
  const { t } = useUi();
  const [open, setOpen] = useState(true);
  const cancel = useRef<HTMLButtonElement>(null);
  return <Dialog open={open} alert title={title} description={label} initialFocus={cancel}
    onOpenChange={next => { if (!next && !busy) setOpen(false); }} onOpenChangeComplete={next => { if (!next) onClose(); }}
    footer={<>
      <Button ref={cancel} disabled={busy} onClick={() => setOpen(false)}>{cancelLabel}</Button>
      <Button variant="primary" disabled={busy} onClick={onConfirm}>
        {busy ? <><Loader2 size={14} className="spin" aria-hidden="true" />{t("Saving…")}</> : confirmLabel}
      </Button>
    </>}>
    <dl className={cn("share-confirm-changes grid gap-2", box)}>{changes.map(([setting, before, after]) => <div key={setting} className={pair}>
      <dt>{setting}</dt>
      <dd className="m-0 flex min-w-0 items-center gap-2 wrap-anywhere"><span>{before}</span><ArrowRight size={14} aria-hidden="true" className="flex-none text-muted-foreground" /><strong className="font-medium">{after}</strong></dd>
    </div>)}</dl>
    <div className="grid gap-2">{notes.map(note => <p key={note} className={hint}>{note}</p>)}</div>
    {error && <Banner tone="danger" announce="assertive">{error}</Banner>}
  </Dialog>;
}
