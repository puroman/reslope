import { useEffect, useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { cn } from "../cn";
import { Input, Pressable } from "../design";
import { useUi } from "../runtime";
import { call } from "./site-data";

const titleClass = "header-title min-w-0 p-2 font-medium wrap-anywhere";

type Props = { slug: string; title: string; canEdit: boolean; onSaved: (message: string) => void; onError: (message: string) => void };

/** Text that turns into a field on click. Enter or leaving the field saves it, Escape puts it back. */
function InlineEditor({ initial, hint, className, field, save, onError }: {
  initial: string;
  hint: string;
  className: string;
  field: { className: string; maxLength: number; "aria-label": string };
  save: (next: string) => Promise<string>;
  onError: (message: string) => void;
}) {
  // What was saved here stands until the page brings a newer value.
  const [saved, setSaved] = useState({ over: initial, value: initial });
  const value = saved.over === initial ? saved.value : initial;
  const [draft, setDraft] = useState<string>();
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const editing = draft !== undefined;
  useEffect(() => { if (editing) input.current?.select(); }, [editing]);
  async function commit() {
    const next = draft!.trim();
    setDraft(undefined);
    if (next === value || !next) return;
    setBusy(true);
    try { setSaved({ over: initial, value: await save(next) }); } catch (error) { onError((error as Error).message); }
    setBusy(false);
  }
  if (editing) return <Input {...field} ref={input} value={draft} onChange={event => setDraft(event.target.value)} onBlur={() => void commit()}
    onKeyDown={event => {
      // With an input method, Enter and Escape accept or drop its suggestion. Safari marks that key only by its code.
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (event.key === "Enter") event.currentTarget.blur();
      else if (event.key === "Escape") setDraft(undefined);
    }} />;
  return <Pressable className={className} disabled={busy} title={hint} onClick={() => setDraft(value)}>
    <span className="min-w-0">{value}</span><Pencil className="flex-none text-(--color-text-secondary)" size={14} aria-hidden="true" />
  </Pressable>;
}

export function TitleEditor({ slug, title, canEdit, onSaved, onError }: Props) {
  const { t, request } = useUi();
  if (!canEdit) return <span className={titleClass} title={title}>{title}</span>;
  return <InlineEditor initial={title} hint={t("Click to rename")} className={cn(titleClass, "as-title [font:var(--type-body-strong)] inline-flex max-w-full cursor-text items-center gap-1.5 rounded-lg")} onError={onError}
    field={{ className: "reader-title-input min-w-0", maxLength: 120, "aria-label": t("Site title") }}
    save={async next => {
      const answer = await call<{ title: string }>(request, `/api/v1/artifacts/${encodeURIComponent(slug)}`, t("Rename failed"), { method: "PATCH", body: { title: next } });
      onSaved(t("Renamed"));
      return answer.title;
    }} />;
}
