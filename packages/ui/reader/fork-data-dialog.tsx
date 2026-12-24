import { Info, Lock } from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";
import type { ForkDataMode, ForkDataOptions } from "@reslope/contracts/artifact-data-http";
import { Button, Checkbox, Chip, ChoiceGroup, ChoiceItem, Dialog } from "../design";
import { useUi } from "../runtime";
import { call, useSiteData } from "./site-data";

export type ForkResult = { slug: string; editToken?: string };
const address = (slug: string) => `/api/v1/artifacts/${encodeURIComponent(slug)}/fork`;

/** Copies a site. A failure carries the server's words, or none: the caller then has its own. */
export async function requestFork(request: typeof fetch, slug: string, data?: ForkDataMode, versionId?: string, shareToken?: string): Promise<ForkResult> {
  const result = await call<ForkResult>(request, address(slug), "", {
    method: "POST", body: data || versionId ? { data, source_version_id: versionId } : undefined, headers: shareToken ? { "x-artifact-share": shareToken } : undefined,
  });
  if (typeof result.slug !== "string") throw new Error();
  return result;
}

const noteClass = "mt-2 mb-0 flex items-start gap-2 text-(--color-text-secondary) [&>svg]:mt-0.5 [&>svg]:flex-none";

type Host = { slug: string; title: string; request: typeof fetch; onClose: () => void; restoreFocus?: () => HTMLElement | null };

/** A question that cannot be left while its answer is being carried out. */
function Question({ title, description, confirm, ready, busy, focusCancel, onConfirm, onClose, restoreFocus, children }: Pick<Host, "onClose" | "restoreFocus"> & {
  title: string; description: string; confirm: string; ready: boolean; busy: boolean; focusCancel?: boolean; onConfirm: () => Promise<void>; children: ReactNode;
}) {
  const { t } = useUi();
  const cancel = useRef<HTMLButtonElement>(null);
  return <Dialog open title={title} description={description} initialFocus={focusCancel ? cancel : undefined} finalFocus={restoreFocus}
    closeDisabled={busy} disablePointerDismissal={busy} onOpenChange={open => { if (!open && !busy) onClose(); }}
    footer={<>
      <Button ref={cancel} variant="secondary" disabled={busy} onClick={onClose}>{t("Cancel")}</Button>
      <Button variant="primary" disabled={busy || !ready} onClick={() => void onConfirm()}>{confirm}</Button>
    </>}>{children}</Dialog>;
}

const REASONS: Record<string, string> = {
  data_copy_disabled: "",
  source_changed: "The source changed. Reopen this dialog and try again.",
  quota_exceeded: "This copy exceeds the storage or document limit.",
  unavailable: "Artifact data is unavailable. Try again.",
};

/** Asks whether a copy starts empty or takes the data the reader may copy. */
export function ForkDataDialog({ slug, versionId, title, request, onCreated, onClose, restoreFocus }: Host & { versionId: string; onCreated: (result: ForkResult) => void }) {
  const { t, locale } = useUi();
  const legendId = useId();
  const { data: offer, error: unread } = useSiteData<{ data: ForkDataOptions }>(request, `${address(slug)}?${new URLSearchParams({ source_version_id: versionId })}`, "");
  const [mode, setMode] = useState<ForkDataMode>("empty");
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function copy() {
    setBusy(true);
    setFailure(undefined);
    try { onCreated(await requestFork(request, slug, mode, versionId)); }
    catch (error) {
      const { code = "" } = error as { code?: string };
      if (code === "data_copy_disabled") setMode("empty");
      setFailure(code in REASONS ? code : "other");
      setBusy(false);
    }
  }
  const options: ForkDataOptions | undefined = failure === "data_copy_disabled" ? { state: "disabled" } : offer?.data;
  const disabled = options?.state === "disabled", Icon = disabled ? Lock : Info;
  const error = failure === undefined ? unread && "Could not check which data can be copied." : REASONS[failure] ?? "Save as new site failed";
  const counted = (count: number, one: string, many: string) => t(count === 1 ? one : many, { count: new Intl.NumberFormat(locale).format(count) });
  return <Question title={t("Save as new site")} description={t("Create an independent copy of {title}.", { title })} confirm={t("Create copy")}
    ready={Boolean(options || unread)} busy={busy} focusCancel onConfirm={copy} onClose={onClose} restoreFocus={restoreFocus}>
    <fieldset className="fork-data-choices m-0 min-w-0 border-0 p-0 [&_[role=radio]]:-order-1" disabled={busy}>
      <legend id={legendId} className="mb-2 flex items-center gap-2 p-0 font-medium">{t("Artifact data")} <Chip>{t("Beta")}</Chip></legend>
      {options?.state === "ready" && options.documents > 0 ? <>
        <ChoiceGroup aria-labelledby={legendId} value={mode} onValueChange={value => setMode(value === "copy" ? "copy" : "empty")}>
          <ChoiceItem value="empty" disabled={busy} title={t("Start empty")} description={t("Create the site with no stored documents.")} />
          <ChoiceItem value="copy" disabled={busy} title={t("Copy eligible data")} description={t("{documents} · {collections}", {
            documents: counted(options.documents, "{count} readable document", "{count} readable documents"),
            collections: counted(options.collections, "{count} collection", "{count} collections"),
          })} />
        </ChoiceGroup>
        <p className={noteClass}><Info size={16} aria-hidden="true" />{t("Personal and private data stay with the original site.")}</p>
      </> : options || unread ? <p className={noteClass}>
        <Icon size={16} aria-hidden="true" />
        <span><strong>{t("Start empty.")}</strong>{" "}{t(disabled ? "The owner has turned off copying data for this site."
          : options ? "There is no readable shared data to copy." : "Create the site with no stored documents.")}</span>
      </p> : <p role="status" className={noteClass}>{t("Loading data…")}</p>}
    </fieldset>
    {error && <p role="alert">{t(error)}</p>}
  </Question>;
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
