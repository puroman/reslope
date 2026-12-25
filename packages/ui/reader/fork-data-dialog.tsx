import { useState, type ReactNode } from "react";
import { Button, Checkbox, Dialog } from "../design";
import { useUi } from "../runtime";
import { call } from "./site-data";

export type ForkResult = { slug: string };
const address = (slug: string) => `/api/v1/artifacts/${encodeURIComponent(slug)}/fork`;

/** Copies a site. A failure carries the server's words, or none: the caller then has its own. */
export async function requestFork(request: typeof fetch, slug: string, versionId?: string, shareToken?: string): Promise<ForkResult> {
  const result = await call<ForkResult>(request, address(slug), "", {
    method: "POST", body: versionId ? { source_version_id: versionId } : undefined, headers: shareToken ? { "x-artifact-share": shareToken } : undefined,
  });
  if (typeof result.slug !== "string") throw new Error();
  return result;
}

type Host = { slug: string; title: string; request: typeof fetch; onClose: () => void; restoreFocus?: () => HTMLElement | null };

/** A question that cannot be left while its answer is being carried out. */
function Question({ title, description, confirm, ready, busy, onConfirm, onClose, restoreFocus, children }: Pick<Host, "onClose" | "restoreFocus"> & {
  title: string; description: string; confirm: string; ready: boolean; busy: boolean; onConfirm: () => Promise<void>; children: ReactNode;
}) {
  const { t } = useUi();
  return <Dialog open title={title} description={description} finalFocus={restoreFocus}
    closeDisabled={busy} disablePointerDismissal={busy} onOpenChange={open => { if (!open && !busy) onClose(); }}
    footer={<>
      <Button variant="secondary" disabled={busy} onClick={onClose}>{t("Cancel")}</Button>
      <Button variant="primary" disabled={busy || !ready} onClick={() => void onConfirm()}>{confirm}</Button>
    </>}>{children}</Dialog>;
}

/** Lets the owner decide whether copies may include shared data. */
export function DataCopySettings({ slug, title, allowed, request, onSaved, onClose, restoreFocus }: Host & { allowed: boolean; onSaved: () => void }) {
  const { t } = useUi();
  const [allowCopy, setAllowCopy] = useState(allowed);
  const [state, setState] = useState<"saving" | "failed">();
  const busy = state === "saving";
  async function save() {
    setState("saving");
    try {
      await call(request, address(slug), "", { method: "PATCH", body: { allowCopy } });
      onSaved();
    } catch { setState("failed"); }
  }
  return <Question title={t("Data settings")} description={t("Choose whether people can include data when they save {title} as a new site.", { title })}
    confirm={t("Save settings")} ready={allowCopy !== allowed} busy={busy} onConfirm={save} onClose={onClose} restoreFocus={restoreFocus}>
    <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-border p-3 hover:bg-accent [&>input]:mt-1 sm:[&>input]:mt-0.5">
      <Checkbox checked={allowCopy} disabled={busy} onChange={event => setAllowCopy(event.target.checked)} />
      <span className="grid gap-0.5"><strong className="font-medium">{t("Allow copies to include shared data")}</strong>
        <small className="text-[13px]/[18px] text-(--color-text-secondary) sm:text-xs/4">{t("People can copy eligible shared documents they can read. Personal and private data stay with this site.")}</small></span>
    </label>
    {state === "failed" && <p role="alert">{t("Could not save data settings. Try again.")}</p>}
  </Question>;
}
