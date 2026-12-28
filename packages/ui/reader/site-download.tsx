import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Download } from "lucide-react";
import type { ReaderVersion } from "@reslope/contracts/browser";
import { cn } from "../cn";
import { Button, NativeDialog, Select } from "../design";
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

type Kind = "single" | "folder" | "document";
const GETS: Record<Kind, string> = {
  single: "You get the page as a ZIP file.",
  folder: "You get the archive that was uploaded, or else a ZIP file with everything in it.",
  document: "You get a ZIP file. The document is in its “original” folder.",
};

type Props = { request: typeof fetch; slug: string; kind: Kind; versionId?: string };

/** A download button. It asks for the version when the page has not chosen one. */
export default function SiteDownload(props: Props) {
  const { t } = useUi();
  const [open, setOpen] = useState(false);
  return <>
    <Button variant="ghost" size="sm" data-ui-action="download" onClick={() => setOpen(true)}>
      <Download size={14} aria-hidden="true" /> {t("Download")}
    </Button>
    {open && createPortal(<DownloadDialog {...props} onClose={() => setOpen(false)} />, document.body)}
  </>;
}

/** The dialog behind the button. The page that opens it itself renders it into the body. */
export function DownloadDialog({ request, slug, kind, versionId, onClose }: Props & { onClose: () => void }) {
  const { t, locale } = useUi();
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<{ busy?: boolean; done?: boolean; error?: string }>({});
  const [versions, setVersions] = useState<ReaderVersion[]>();
  const [selected, setSelected] = useState(versionId ?? "");
  const { busy = false, done, error } = state;
  /** Closing the dialog gives up what it still waits for. */
  const [leaving] = useState(() => new AbortController());
  useEffect(() => { dialog.current?.showModal(); }, []);
  const close = () => { leaving.abort(); onClose(); };

  async function loadVersions() {
    setState({ busy: true });
    try {
      setVersions((await call<{ versions: ReaderVersion[] }>(request, `/api/v1/artifacts/${encodeURIComponent(slug)}/versions`, t("Could not load the versions."), { signal: leaving.signal })).versions);
      setState({});
    } catch (failure) { setState({ error: (failure as Error).message }); }
  }
  async function download(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setState({ busy: true });
    try {
      await downloadSite(request, slug, selected || undefined, () => setState({ error: t("Could not start the download.") }), leaving.signal);
      setState({ done: true });
    } catch (failure) { setState({ error: (failure as Error).message || t("Could not start the download.") }); }
  }

  return <NativeDialog ref={dialog} className={dialogClass} aria-labelledby={titleId} onClose={close}>
    <form className="grid gap-4 px-5 pt-4 pb-4" onSubmit={event => void download(event)}>
      <h2 id={titleId} className="m-0 text-[17px]/6 font-semibold sm:text-[15px]/[22px]">{t("Download")}</h2>
      <p className={noteClass}>{t(GETS[kind])}</p>
      {!versionId && <>
        <label className={labelClass}><span>{t("Version")}</span>
          <Select value={selected} disabled={busy} onChange={event => { setSelected(event.target.value); setState({ error }); }}>
            <option value="">{t("Current version")}</option>
            {versions?.map((version, index) => <option key={version.id} value={version.id}>
              v{version.number ?? versions.length - index} · {relTime(version.createdAt, t, locale)}{version.current ? ` · ${t("Current")}` : ""}
            </option>)}
          </Select>
        </label>
        {!versions && <Button className="justify-self-start" variant="ghost" size="sm" disabled={busy} onClick={() => void loadVersions()}>{t("Choose a historical version")}</Button>}
      </>}
      {error && <p className="m-0 text-destructive" role="alert">{error}</p>}
      {done && <p className={noteClass} role="status">{t("Download started")}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" size="md" onClick={close}>{t(busy ? "Cancel" : "Close")}</Button>
        <Button type="submit" variant="primary" size="md" disabled={busy} busy={busy}>
          <Download size={14} aria-hidden="true" />{t("Download")}
        </Button>
      </div>
    </form>
  </NativeDialog>;
}
