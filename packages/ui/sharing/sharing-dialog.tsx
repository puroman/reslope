import { useId, useState, type FormEvent, type ReactNode } from "react";
import { Banner, Button, Dialog } from "../design";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { fieldset } from "./classes";
import { failureText } from "./sharing-request";

/** A form in a dialog. It stays open and locked while it saves, and shows why it could not. */
export default function SharingDialog({ title, confirmLabel, children, disabled = false, danger, onClose, onSubmit }: {
  title: string;
  confirmLabel: string;
  children: ReactNode;
  disabled?: boolean;
  danger?: boolean;
  onClose: () => void;
  onSubmit: () => Promise<void>;
}) {
  const { t } = useUi(), form = useId();
  const [open, setOpen] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const close = () => setOpen(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || disabled) return;
    setBusy(true);
    setError("");
    try { await onSubmit(); }
    catch (failure) { setError(failureText(failure)); }
    finally { setBusy(false); }
  }
  return <Dialog open={open} size="wide" placement="top" disablePointerDismissal closeDisabled={busy}
    title={title} onOpenChange={next => { if (!next && !busy) close(); }} onOpenChangeComplete={next => { if (!next) onClose(); }}
    footer={<>
      <Button disabled={busy} onClick={close}>{t("Cancel")}</Button>
      <Button type="submit" form={form} variant={danger ? "danger" : "primary"} disabled={busy || disabled}>{busy ? t("Saving…") : confirmLabel}</Button>
    </>}>
    <form id={form} onSubmit={event => void submit(event)}>
      <fieldset className={cn(fieldset, "gap-4")} disabled={busy}>{children}</fieldset>
    </form>
    {error && <Banner tone="danger" announce="assertive">{t(error)}</Banner>}
  </Dialog>;
}
