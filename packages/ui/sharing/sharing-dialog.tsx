import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Banner, Button, Dialog } from "../design";
import { useUi } from "../runtime";
import { failureText } from "./sharing-request";
import "./sharing-surfaces.css";

/** A form in a dialog. It stays open and locked while it saves, and shows why it could not. */
export default function SharingDialog({ title, description, confirmLabel, headerActions, children, disabled = false, danger, alert, onBack, onClose, onSubmit }: {
  title: string;
  description?: string;
  confirmLabel: string;
  headerActions?: ReactNode;
  children: ReactNode;
  disabled?: boolean;
  danger?: boolean;
  alert?: boolean;
  onBack?: () => void;
  onClose: () => void;
  onSubmit: () => Promise<void>;
}) {
  const { t } = useUi(), form = useId(), cancel = useRef<HTMLButtonElement>(null);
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
  return <Dialog open={open} alert={alert} size="wide" placement="top" disablePointerDismissal closeDisabled={busy}
    title={title} description={description} initialFocus={alert ? cancel : undefined}
    onOpenChange={next => { if (!next && !busy) close(); }} onOpenChangeComplete={next => { if (!next) onClose(); }}
    headerActions={headerActions && <fieldset className="scope-header-actions" disabled={busy}>{headerActions}</fieldset>}
    footer={<>
      <Button ref={cancel} disabled={busy} onClick={onBack ?? close}>{t(onBack ? "Back" : "Cancel")}</Button>
      <Button type="submit" form={form} variant={danger ? "danger" : "primary"} disabled={busy || disabled}>{busy ? t("Saving…") : confirmLabel}</Button>
    </>}>
    <form id={form} onSubmit={event => void submit(event)}>
      <fieldset className="scope-form-fields" disabled={busy}>{children}</fieldset>
    </form>
    {error && <Banner tone="danger" announce="assertive">{t(error)}</Banner>}
  </Dialog>;
}
