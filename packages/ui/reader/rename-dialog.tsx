import { useId, useRef, useState, type ComponentProps, type FormEvent } from "react";
import { Banner, Button, Dialog, Input } from "../design";
import { useUi } from "../runtime";
import { call } from "./site-data";

/** Gives the artifact another title. */
export default function RenameDialog({ slug, title, onSaved, onClose, finalFocus }: {
  slug: string; title: string; onSaved: () => void; onClose: () => void;
} & Pick<ComponentProps<typeof Dialog>, "finalFocus">) {
  const { t, request } = useUi();
  const form = useId(), field = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(title);
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  async function save(event: FormEvent) {
    event.preventDefault();
    const next = value.trim();
    if (!next || busy) return;
    setBusy(true);
    setProblem("");
    try {
      if (next !== title) {
        await call(request, `/api/v1/artifacts/${encodeURIComponent(slug)}`, t("Rename failed"), { method: "PATCH", body: { title: next } });
        onSaved();
      }
      setOpen(false);
    } catch (failure) { setProblem((failure as Error).message); }
    setBusy(false);
  }
  return <Dialog title={t("Rename")} open={open} onOpenChange={setOpen} onOpenChangeComplete={shown => { if (!shown) onClose(); }} initialFocus={field} finalFocus={finalFocus}
    footer={<>
      <Button onClick={() => setOpen(false)}>{t("Cancel")}</Button>
      <Button form={form} type="submit" variant="primary" disabled={busy || !value.trim()}>{t("Save")}</Button>
    </>}>
    <form id={form} className="grid gap-3" onSubmit={event => void save(event)}>
      <Input ref={field} className="reader-title-input" value={value} maxLength={120} aria-label={t("Title")} onFocus={event => event.target.select()} onChange={event => setValue(event.target.value)} />
      {problem && <Banner tone="danger" announce="assertive">{problem}</Banner>}
    </form>
  </Dialog>;
}
