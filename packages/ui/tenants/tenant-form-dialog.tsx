import { useId, useState, type FormEvent, type ReactNode } from "react";
import { dialogForm } from "../account/classes";
import { cn } from "../cn";
import { Banner, Button, Dialog } from "../design";
import { useUi } from "../runtime";
import { failureText } from "../sharing/sharing-request";

type Props = {
  title: string; confirmLabel: string; danger?: boolean; disabled?: boolean; children: ReactNode;
  onSubmit: () => Promise<void>; onClose: () => void;
};

/** Closes once `onSubmit` is done. When it throws, the dialog stays with what was typed and says why. */
export default function TenantFormDialog({ title, confirmLabel, danger, disabled, children, onSubmit, onClose }: Props) {
  const { t } = useUi();
  const form = useId();
  const [saving, setSaving] = useState(false), [refusal, setRefusal] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || disabled) return;
    setSaving(true);
    setRefusal("");
    try {
      await onSubmit();
      onClose();
    } catch (cause) {
      setRefusal(failureText(cause));
      setSaving(false);
    }
  }
  const buttons = <>
    <Button disabled={saving} onClick={onClose}>{t("Cancel")}</Button>
    <Button type="submit" form={form} variant={danger ? "danger" : "primary"} disabled={saving || disabled}>{saving ? t("Saving…") : confirmLabel}</Button>
  </>;
  return <Dialog open title={title} footer={buttons} disablePointerDismissal onOpenChange={open => { if (!open && !saving) onClose(); }}>
    <form id={form} className={cn("tenant-form", dialogForm)} onSubmit={submit}>
      <fieldset className={cn(dialogForm, "m-0 border-0 p-0 [&_p]:m-0 [&_p]:text-(--color-text-secondary)")} disabled={saving}>{children}</fieldset>
      {refusal && <Banner tone="danger" announce="assertive">{t(refusal)}</Banner>}
    </form>
  </Dialog>;
}
