import { artifactStatusSchema, lifecycleChangeSchema, lifecycleStateSchema, type ArtifactStatus, type LifecycleState } from "@reslope/contracts/artifact-status";
import { Banner, Button, Checkbox, Dialog, Field, Input, Select, Textarea } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import { useEffect, useRef, useState } from "react";

export function ArtifactLifecycleDialog({ slug, title, onClose, onSaved, restoreFocus }: {
  slug: string; title: string; onClose: () => void; onSaved: () => void; restoreFocus: HTMLElement;
}) {
  const { t, request } = useUi();
  const [status, setStatus] = useState<ArtifactStatus>();
  const [state, setState] = useState<LifecycleState>("active");
  const [draft, setDraft] = useState(false);
  const [reason, setReason] = useState("");
  const [replacement, setReplacement] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  const base = `/api/v1/artifacts/${encodeURIComponent(slug)}`;
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const res = await request(`${base}?view=metadata`, { signal: controller.signal, cache: "no-store" });
        if (!res.ok) throw new Error();
        const data = artifactStatusSchema.parse((await res.json()).status);
        if (data.revision === undefined) throw new Error();
        if (controller.signal.aborted) return;
        setStatus(data);
        setState(data.lifecycle.state);
        setDraft(Boolean(data.draft));
        setReason(data.lifecycle.reason ?? "");
        setReplacement(data.lifecycle.replacement?.slug ?? "");
      } catch {
        if (!controller.signal.aborted) setError(t("Could not load artifact status"));
      }
    })();
    return () => controller.abort();
  }, [base, request, reload, t]);

  async function save() {
    if (busy || status?.revision === undefined) return;
    const change = lifecycleChangeSchema.safeParse({ state, expectedRevision: status.revision,
      ...(state === "active" ? { draft } : { reason }),
      ...(state === "superseded" ? { replacementSlug: replacement.trim() } : {}),
    });
    if (!change.success) { setError(t("Enter a valid replacement artifact slug")); return; }
    setBusy(true);
    setError("");
    try {
      const res = await request(`${base}/lifecycle`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(change.data) });
      if (res.status === 409) {
        const current = artifactStatusSchema.safeParse((await res.json()).status);
        if (current.success) setStatus(current.data);
        setError(t("Artifact status changed. Review your choices and save again."));
      } else if (res.status === 404 && state === "superseded") {
        setError(t("Choose an active replacement you can open in this workspace"));
      } else if (!res.ok) throw new Error();
      else { onSaved(); onClose(); }
    } catch {
      setError(t("Could not save artifact status"));
    } finally {
      setBusy(false);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }} title={t("Artifact status")}
    description={title} closeDisabled={busy} finalFocus={() => restoreFocus}
    footer={<><Button variant="secondary" onClick={onClose} disabled={busy}>{t("Cancel")}</Button>
      <Button variant="primary" onClick={() => form.current?.requestSubmit()} disabled={busy || !status}>{t(busy ? "Saving…" : "Save status")}</Button></>}>
    {error && <Banner tone="warning" announce="polite">{error}</Banner>}
    {status ? <form ref={form} onSubmit={event => { event.preventDefault(); void save(); }}>
      <Field label={t("Status")}><Select value={state} onChange={event => setState(lifecycleStateSchema.parse(event.target.value))} disabled={busy}>
        <option value="active">{t("Active")}</option><option value="retired">{t("Retired")}</option><option value="superseded">{t("Superseded")}</option>
      </Select></Field>
      {state === "active" && !status.official && <label><Checkbox checked={draft} disabled={busy} onChange={event => setDraft(event.target.checked)} /> {t("Mark as Draft")}</label>}
      {state === "superseded" && <Field label={t("Replacement artifact slug")}>
        <Input required value={replacement} onChange={event => setReplacement(event.target.value)} disabled={busy} />
      </Field>}
      {state !== "active" && <Field label={t("Reason (optional, visible to readers)")}>
        <Textarea value={reason} onChange={event => setReason(event.target.value)} maxLength={300} rows={2} disabled={busy} />
      </Field>}
    </form> : error ? <Button variant="ghost" onClick={() => { setError(""); setReload(n => n + 1); }}>{t("Retry")}</Button> : <p role="status">{t("Loading…")}</p>}
  </Dialog>;
}
