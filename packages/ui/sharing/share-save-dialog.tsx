import { ArrowRight, Loader2 } from "lucide-react";
import { useRef, useState } from "react";
import { Banner, Button, Dialog } from "../design";
import { useUi } from "../runtime";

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
    <dl className="share-confirm-changes">{changes.map(([setting, before, after]) => <div key={setting}>
      <dt>{setting}</dt>
      <dd><span>{before}</span><ArrowRight size={14} aria-hidden="true" /><strong>{after}</strong></dd>
    </div>)}</dl>
    <div className="share-confirm-note">{notes.map(note => <p key={note}>{note}</p>)}</div>
    {error && <Banner tone="danger" announce="assertive">{error}</Banner>}
  </Dialog>;
}
