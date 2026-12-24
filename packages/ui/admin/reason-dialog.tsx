import { useId, useState, type FormEvent } from "react";
import { dialogForm } from "../account/classes";
import { cn } from "../cn";
import { Banner, Button, Dialog, Field, Input, Textarea } from "../design";
import { useUi } from "../runtime";

type Props = {
  open: boolean; title: string; body: string; confirmLabel: string;
  reasonRequired?: boolean; reasonHint?: string; inputLabel?: string; inputType?: "email"; danger?: boolean;
  onConfirm: (reason: string) => Promise<void>; onClose: () => void;
};

export default function ReasonDialog({ open, title, body, confirmLabel, reasonRequired, reasonHint, inputLabel, inputType, danger, onClose, onConfirm }: Props) {
  const { t } = useUi();
  const id = useId();
  const [text, edit] = useState("");
  const [status, setStatus] = useState<string | null>("");
  const busy = status === null;
  const disabled = busy || !!reasonRequired && !text.trim();
  // Reset here rather than remount: the dialog has to stay mounted for its closing animation.
  function close() {
    edit("");
    setStatus("");
    onClose();
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (disabled) return;
    setStatus(null);
    try { await onConfirm(text.trim()); close(); }
    catch (cause) { setStatus(cause instanceof Error ? cause.message : String(cause)); }
  }
  const buttons = <>
    <Button onClick={close} disabled={busy}>{t("Cancel")}</Button>
    <Button form={id} type="submit" disabled={disabled} variant={danger ? "danger" : "primary"}>{confirmLabel}</Button>
  </>;
  return <Dialog open={open} title={title} description={body} disablePointerDismissal footer={buttons}
    onOpenChange={visible => { if (!visible && !busy) close(); }}>
    <form className={cn("admin-form", dialogForm)} id={id} onSubmit={submit}>
      <Field label={inputLabel ?? (reasonRequired ? t("Reason (required)") : t("Reason (optional)"))}>
        {inputType === "email"
          ? <Input autoFocus required type="email" maxLength={254} value={text} onChange={e => edit(e.target.value)} />
          : <Textarea autoFocus rows={3} maxLength={500} placeholder={reasonHint} value={text} onChange={e => edit(e.target.value)} />}
      </Field>
      {status && <Banner tone="danger" announce="assertive">{status}</Banner>}
    </form>
  </Dialog>;
}
