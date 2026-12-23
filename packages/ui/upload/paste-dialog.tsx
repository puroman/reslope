import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Button, Dialog, Field, Input, Textarea } from "../design";
import { useUi } from "../runtime";

export interface PastedPage { title: string; html: string }

export function PasteDialog({ page, change, busy, publish, close, children }: {
  page: PastedPage; change: (page: PastedPage) => void; busy: boolean; publish: () => void; close: () => void; children: ReactNode;
}) {
  const { t } = useUi();
  return <Dialog open title={t("Paste HTML")} size="wide" className="paste-panel" closeDisabled={busy} onOpenChange={open => { if (!open && !busy) close(); }}
    footer={<>
      <Button variant="ghost" disabled={busy} onClick={close}>{t("Cancel")}</Button>
      <Button data-ui-action="upload" variant="primary" disabled={busy} onClick={publish}>
        {busy ? <><Loader2 size={16} className="spin" /> {t("Publishing")}</> : t("Publish and get a link")}
      </Button>
    </>}>
    <Field id="paste-title" label={t("Title (optional)")}>
      <Input id="paste-title" value={page.title} placeholder={t("My site")} onChange={event => change({ ...page, title: event.target.value })} />
    </Field>
    <Field id="paste-html" label="HTML">
      <Textarea code className="min-h-40 sm:min-h-40" id="paste-html" value={page.html} placeholder="<!doctype html> …" spellCheck={false} onChange={event => change({ ...page, html: event.target.value })} />
    </Field>
    {children}
  </Dialog>;
}
