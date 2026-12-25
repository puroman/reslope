import { useId, useRef, useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { Banner, Button, Dialog } from "./design";
import { useUi } from "./runtime";
import { usePhone } from "./use-phone";

type Props = {
  title: string; body: string; confirmLabel: string; cancelLabel?: string; cancelPrimary?: boolean; danger?: boolean;
  onConfirm(): Promise<void>; onClose(): void; onDismiss?(): void;
};

export default function ConfirmDialog(props: Props) {
  const { t } = useUi();
  const size = usePhone() ? "lg" : "md";
  const id = useId(), cancel = useRef<HTMLButtonElement>(null);
  const running = useRef(false), finished = useRef(props.onDismiss ?? props.onClose);
  const [state, set] = useState<"open" | "submitting" | "closing">("open");
  const [error, report] = useState("");
  const busy = state === "submitting";
  function close(callback: () => void) { finished.current = callback; set("closing"); }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (running.current) return;
    running.current = true;
    report("");
    set("submitting");
    try { await props.onConfirm(); close(props.onClose); }
    catch (reason) { report(reason instanceof Error ? reason.message : t("Something went wrong")); set("open"); }
    finally { running.current = false; }
  }
  const action = props.danger ? "danger" : props.cancelPrimary ? "secondary" : "primary";
  const buttons = <>
    <Button ref={cancel} size={size} disabled={busy} variant={props.cancelPrimary ? "primary" : "secondary"}
      onClick={() => close(props.onClose)}>{props.cancelLabel ?? t("Cancel")}</Button>
    <Button form={id} size={size} variant={action} disabled={busy} type="submit" aria-busy={busy}>
      {busy && <Loader2 className="spin" aria-hidden="true" size={14} />} {props.confirmLabel}
    </Button>
  </>;
  return <Dialog alert title={props.title} description={props.body} initialFocus={cancel} footer={buttons}
    open={state !== "closing"} onOpenChange={open => { if (!open && !running.current) close(props.onDismiss ?? props.onClose); }}
    onOpenChangeComplete={open => { if (!open) finished.current(); }}>
    <form id={id} onSubmit={submit}>{error && <Banner announce="assertive" tone="danger">{error}</Banner>}</form>
  </Dialog>;
}
