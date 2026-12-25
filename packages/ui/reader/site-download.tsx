import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Download, Loader2 } from "lucide-react";
import type { ReaderVersion } from "@reslope/contracts/browser";
import { managementReasonHeaders } from "@reslope/contracts/management-reason";
import { cn } from "../cn";
import { Button, NativeDialog, Select, Textarea } from "../design";
import { relTime } from "../rel-time";
import { useUi } from "../runtime";
import { downloadSite } from "./download";
import { call } from "./site-data";

/* The look of the design dialog. This one stays native: it opens above a side panel and has to stay on top of it. */
const dialogClass = cn("m-auto w-[min(27.5rem,calc(100vw-2rem))] rounded-2xl border border-border bg-popover p-0 text-base/6 text-popover-foreground backdrop:bg-(--color-scrim) sm:text-sm/5",
  "shadow-[0_32px_72px_-24px_--theme(--color-black/42%),0_4px_14px_-4px_--theme(--color-black/10%)]",
  "dark:shadow-[0_32px_72px_-24px_--theme(--color-black/100%),0_4px_14px_-4px_--theme(--color-black/60%)]");
const labelClass = "grid gap-1.5 text-[13px]/[18px] font-medium text-(--color-text-secondary) sm:text-xs/4";
const noteClass = "m-0 text-(--color-text-secondary)";

type Props = { request: typeof fetch; slug: string; editToken?: string | null; versionId?: string; management?: boolean };

/** A download button. It asks for the version when the page has not chosen one, and for a reason when an administrator downloads. */
export default function SiteDownload({ label, menuItem = true, ...props }: Props & { label?: string; menuItem?: boolean }) {
  const { t } = useUi();
  const [open, setOpen] = useState(false);
  return <>
    <Button variant={menuItem ? "menu" : "ghost"} size={menuItem ? "md" : "sm"} data-ui-action="download" role={menuItem ? "menuitem" : undefined}
      className={menuItem ? "reader-menu-action" : undefined} onClick={() => setOpen(true)}>
      <Download size={14} aria-hidden="true" /> {label ?? t(props.versionId ? "Download this version" : "Download")}
    </Button>
    {open && createPortal(<DownloadDialog {...props} onClose={() => setOpen(false)} />, document.body)}
  </>;
}

/** The dialog behind the button. The page that opens it itself renders it into the body. */
export function DownloadDialog({ request, slug, editToken, versionId, management, onClose }: Props & { onClose: () => void }) {
  const { t, locale } = useUi();
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<{ busy?: boolean; done?: boolean; error?: string }>({});
  const [reason, setReason] = useState("");
  const [versions, setVersions] = useState<ReaderVersion[]>();
  const [selected, setSelected] = useState(versionId ?? "");
  const { busy = false, done, error } = state;
  const ready = !busy && (!management || Boolean(reason.trim()));
  const headers: Record<string, string> = { ...(editToken && { "x-edit-token": editToken }), ...(management && managementReasonHeaders(reason)) };
  useEffect(() => { dialog.current?.showModal(); }, []);

  async function loadVersions() {
    setState({ busy: true });
    try {
      setVersions((await call<{ versions: ReaderVersion[] }>(request, `/api/v1/artifacts/${encodeURIComponent(slug)}/versions`, t("Failed to load"), { headers })).versions);
      setState({});
    } catch (failure) { setState({ error: (failure as Error).message }); }
  }
  async function download(event: FormEvent) {
    event.preventDefault();
    if (!ready) return;
    setState({ busy: true });
    try {
      await downloadSite(request, slug, selected || undefined, headers, () => setState({ error: t("The browser could not start the download. Please try again.") }));
      setState({ done: true });
    } catch (failure) { setState({ error: (failure as Error).message || t("Failed to download") }); }
  }

  return <NativeDialog ref={dialog} className={dialogClass} aria-labelledby={titleId} onClose={onClose} onCancel={event => { if (busy) event.preventDefault(); }}>
    <form className="grid gap-4 px-5 pt-4 pb-4" onSubmit={event => void download(event)}>
      <h2 id={titleId} className="m-0 text-[17px]/6 font-semibold sm:text-[15px]/[22px]">{t("Download")}</h2>
      <p className={noteClass}>{t("Uploaded archives keep their original format. Folders and other artifacts download as ZIP; documents include the original file in original/. Unsaved edits are not included.")}</p>
      {management && <>
        <label className={labelClass}><span>{t("Reason (required)")}</span>
          <Textarea required maxLength={500} rows={3} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} />
        </label>
        <p className={noteClass}>{t("Administrative downloads are recorded in the audit log.")}</p>
      </>}
      {versionId ? <p className={noteClass}>{t("Downloads the saved version selected here.")}</p> : <>
        <label className={labelClass}><span>{t("Version")}</span>
          <Select value={selected} disabled={busy} onChange={event => { setSelected(event.target.value); setState({ error }); }}>
            <option value="">{t("Current version")}</option>
            {versions?.map((version, index) => <option key={version.id} value={version.id}>
              v{version.number ?? versions.length - index} · {relTime(version.createdAt, t, locale)}{version.current ? ` · ${t("Current")}` : ""}
            </option>)}
          </Select>
        </label>
        {!versions && <Button className="justify-self-start" variant="ghost" size="sm" disabled={!ready} onClick={() => void loadVersions()}>{t("Choose a historical version")}</Button>}
      </>}
      {error && <p className="m-0 text-destructive" role="alert">{error}</p>}
      {done && <p className={noteClass} role="status">{t("Download started")}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" size="md" disabled={busy} onClick={onClose}>{t("Close")}</Button>
        <Button type="submit" variant="primary" size="md" disabled={!ready}>
          {busy ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <Download size={14} aria-hidden="true" />}{t("Download")}
        </Button>
      </div>
    </form>
  </NativeDialog>;
}
