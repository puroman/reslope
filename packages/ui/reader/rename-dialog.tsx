import { useEffect, useId, useRef, useState, type ComponentProps, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { Banner, Button, Dialog, Input } from "../design";
import { useUi } from "../runtime";
import { usePhone } from "../use-phone";
import { answerInTime, call, inWords, siteNow } from "./site-data";

/** Gives the artifact another title. */
export default function RenameDialog({ slug, title, onSaved, onClose, finalFocus }: {
  slug: string; title: string; onSaved: () => void; onClose: () => void;
} & Pick<ComponentProps<typeof Dialog>, "finalFocus">) {
  const { t, request } = useUi();
  const size = usePhone() ? "lg" : "md";
  const form = useId(), field = useRef<HTMLInputElement>(null), chosen = useRef(false);
  const [value, setValue] = useState(title);
  /** The title that Save replaces, as far as this person knows. */
  const [replaced, setReplaced] = useState(title);
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const typed = open && value !== title;
  // Without this, a reload or a link from outside takes the new title away without a question.
  useEffect(() => {
    if (!typed) return;
    const stay = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", stay);
    return () => window.removeEventListener("beforeunload", stay);
  }, [typed]);
  async function save(event: FormEvent) {
    event.preventDefault();
    const next = value.trim();
    if (!next || busy) return;
    setBusy(true);
    setProblem("");
    try {
      if (next !== title || replaced !== title) {
        const now = await siteNow(request, slug);
        if (now && now.title !== replaced && now.title !== next) {
          setReplaced(now.title);
          throw new Error(t("It was renamed to “{title}” meanwhile. Save again to replace that.", { title: now.title }));
        }
        await call(request, `/api/v1/artifacts/${encodeURIComponent(slug)}`, t("Rename failed"), { method: "PATCH", body: { title: next }, signal: answerInTime() });
        onSaved();
      }
      setOpen(false);
    } catch (failure) {
      flushSync(() => { setProblem(inWords(failure as Error, t)); setBusy(false); });
      field.current?.focus();
    }
  }
  return <Dialog title={t("Rename")} open={open} closeDisabled={busy} onOpenChange={next => { if (!busy) setOpen(next); }} onOpenChangeComplete={shown => { if (!shown) onClose(); }} initialFocus={field} finalFocus={finalFocus}
    footer={<>
      <Button size={size} disabled={busy} onClick={() => setOpen(false)}>{t("Cancel")}</Button>
      <Button size={size} form={form} type="submit" variant="primary" disabled={busy || !value.trim()}>{t("Save")}</Button>
    </>}>
    <form id={form} className="grid gap-3" onSubmit={event => void save(event)}>
      <Input ref={field} className="reader-title-input" value={value} disabled={busy} maxLength={120} aria-label={t("Title")} onFocus={({ target }) => {
        // Only as it opens: later the keyboard comes back to what was typed.
        if (!chosen.current) target.select();
        chosen.current = true;
      }} onChange={event => setValue(event.target.value)} />
      {problem && <Banner tone="danger" announce="assertive">{problem}</Banner>}
    </form>
  </Dialog>;
}
