import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { Banner, Button, Dialog } from "./design";
import { useUi } from "./runtime";
import { usePhone } from "./use-phone";

type Props = {
  title: string; body: string; confirmLabel: string; cancelLabel?: string; cancelPrimary?: boolean; danger?: boolean;
  /** An artifact asks, and not the person. It chooses the moment, so the second press of a double click may land on the answer. */
  fromArtifact?: boolean;
  onConfirm(): Promise<void>; onClose(): void; onDismiss?(): void;
};

const REST_MS = 500;
/** False until the question has been on screen for a moment without a press. Quick presses one after another keep it so. */
function useRest(wanted: boolean) {
  const [rested, setRested] = useState(!wanted);
  useEffect(() => {
    if (rested) return;
    let timer: ReturnType<typeof setTimeout>, frame = 0;
    const hold = () => clearTimeout(timer), wait = () => { hold(); timer = setTimeout(() => setRested(true), REST_MS); };
    // The second frame comes when the first one was drawn.
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(wait); });
    window.addEventListener("pointerdown", hold, true);
    for (const type of ["pointerup", "pointercancel"]) window.addEventListener(type, wait, true);
    return () => {
      hold();
      cancelAnimationFrame(frame);
      window.removeEventListener("pointerdown", hold, true);
      for (const type of ["pointerup", "pointercancel"]) window.removeEventListener(type, wait, true);
    };
  }, [rested]);
  return rested;
}

export default function ConfirmDialog(props: Props) {
  const { t } = useUi();
  const size = usePhone() ? "lg" : "md";
  const id = useId(), cancel = useRef<HTMLButtonElement>(null);
  const running = useRef(false), finished = useRef(props.onDismiss ?? props.onClose);
  const [state, set] = useState<"open" | "submitting" | "closing">("open");
  const [error, report] = useState("");
  const busy = state === "submitting", rested = useRest(Boolean(props.fromArtifact));
  function close(callback: () => void) { finished.current = callback; set("closing"); }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (running.current) return;
    running.current = true;
    report("");
    set("submitting");
    try { await props.onConfirm(); close(props.onClose); }
    catch (reason) {
      flushSync(() => { report(reason instanceof Error ? reason.message : t("Could not finish this.")); set("open"); });
      // The button that was pressed had to let go of the keyboard. What is asked now starts as the question did.
      cancel.current?.focus();
    }
    finally { running.current = false; }
  }
  const action = props.danger ? "danger" : props.cancelPrimary ? "secondary" : "primary";
  const buttons = <>
    <Button ref={cancel} size={size} disabled={busy} variant={props.cancelPrimary ? "primary" : "secondary"}
      onClick={() => close(props.onClose)}>{props.cancelLabel ?? t("Cancel")}</Button>
    <Button form={id} size={size} variant={action} disabled={busy || !rested} type="submit" busy={busy}>{props.confirmLabel}</Button>
  </>;
  return <Dialog alert title={props.title} description={props.body} initialFocus={cancel} footer={buttons}
    open={state !== "closing"} onOpenChange={open => { if (!open && !running.current) close(props.onDismiss ?? props.onClose); }}
    onOpenChangeComplete={open => { if (!open) finished.current(); }}>
    <form id={id} onSubmit={submit}>{error && <Banner announce="assertive" tone="danger">{error}</Banner>}</form>
  </Dialog>;
}
