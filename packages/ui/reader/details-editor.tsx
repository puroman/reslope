import { useEffect, useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { cn } from "../cn";
import { Input, Pressable } from "../design";
import { useUi } from "../runtime";
import { call } from "./site-data";

export const DESCRIPTION_INPUT_MAX = 200;
const titleClass = "header-title min-w-0 p-2 font-medium wrap-anywhere";
const descriptionClass = "viewer-description inline-flex max-w-full items-center gap-1 p-2 text-[13px]/[18px] wrap-anywhere text-muted-foreground sm:text-xs/4";

type Props = { slug: string; canEdit: boolean; onSaved: (message: string) => void; onError: (message: string) => void };

/** Text that turns into a field on click. Enter or leaving the field saves it, Escape puts it back. */
function InlineEditor({ initial, required, empty, hint, className, field, save, onError }: {
  initial: string;
  required?: boolean;
  empty?: string;
  hint: (value: string) => string;
  className: string;
  field: { className: string; maxLength: number; "aria-label": string; placeholder?: string };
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
    if (next === value || (required && !next)) return;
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
  return <Pressable className={className} data-artifact-description={empty === undefined ? undefined : ""} disabled={busy} title={hint(value)} onClick={() => setDraft(value)}>
    <span className="min-w-0">{value || empty}</span><Pencil className="flex-none text-(--color-text-secondary)" size={14} aria-hidden="true" />
  </Pressable>;
}

export function TitleEditor({ slug, title, canEdit, onSaved, onError }: Props & { title: string }) {
  const { t, request } = useUi();
  if (!canEdit) return <span className={titleClass} title={title}>{title}</span>;
  return <InlineEditor initial={title} required hint={() => t("Click to rename")} className={cn(titleClass, "as-title [font:var(--type-body-strong)] inline-flex max-w-full cursor-text items-center gap-1.5 rounded-lg")} onError={onError}
    field={{ className: "reader-title-input min-w-0", maxLength: 120, "aria-label": t("Site title") }}
    save={async next => {
      const answer = await call<{ title: string }>(request, `/api/v1/artifacts/${encodeURIComponent(slug)}`, t("Rename failed"), { method: "PATCH", body: { title: next } });
      onSaved(t("Renamed"));
      return answer.title;
    }} />;
}

export function DescriptionEditor({ slug, description, canEdit, onSaved, onError }: Props & { description: string | null }) {
  const { t, request } = useUi();
  if (!canEdit) return description ? <span data-artifact-description className={descriptionClass} title={description}>{description}</span> : null;
  return <InlineEditor initial={description ?? ""} empty={t("Add description")} hint={value => value || t("Add a one-line description")}
    className={cn(descriptionClass.replace("viewer-description ", ""), "cursor-text rounded-lg [font:var(--type-small)] viewer-description as-description")} onError={onError}
    field={{ className: "min-w-0", maxLength: DESCRIPTION_INPUT_MAX, "aria-label": t("Description"), placeholder: t("One line about this artifact") }}
    save={async next => {
      const answer = await call<{ description: string | null }>(request, `/api/v1/artifacts/${encodeURIComponent(slug)}/description`, t("Could not save the description"), { method: "PUT", body: { description: next } });
      onSaved(t(answer.description ? "Description saved" : "Description removed"));
      return answer.description ?? "";
    }} />;
}
