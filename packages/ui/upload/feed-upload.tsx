import { createContext, useContext, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Loader2, Plus } from "lucide-react";
import { cn } from "../cn";
import ConfirmDialog from "../confirm-dialog";
import { Button, Dialog, Progress, Tooltip } from "../design";
import { overlaySurface } from "../design/overlay";
import { useUi } from "../runtime";
import { browserUploads } from "./browser-uploads";
import { droppedFiles, isEmpty, packageFor, type Picked } from "./core/files";
import type { UploadProblem } from "./core/problem";
import { ARCHIVES, DOCUMENTS, PAGES, useFilePicker } from "./file-picker";
import { PageDrop } from "./page-drop";
import { problemFrom, ProblemNotice, quotaTitle } from "./problem-notice";
import type { PublishActions } from "./publish-actions";
import { UploadConfirmation } from "./upload-confirmation";
import { useUploadLeaveGuard } from "./upload-leave-guard";

const feedbackClass = cn("inline-upload-feedback fixed end-4 bottom-[calc(1rem+env(safe-area-inset-bottom,0px))] z-(--layer-overlay) grid w-max max-w-[min(27.5rem,calc(100%-2rem))] gap-2 p-3 text-base/6 sm:text-sm/5",
  // A problem alone is its own card.
  "has-[>.ds-banner:only-child]:border-0 has-[>.ds-banner:only-child]:p-0", overlaySurface);

const triggerClass = cn("home-upload-trigger flex-none max-sm:w-8 max-sm:border-transparent max-sm:bg-transparent max-sm:px-0 max-sm:text-foreground max-sm:shadow-none",
  "max-sm:hover:bg-accent max-sm:active:bg-accent");

const UploadContext = createContext<{ busy: boolean; browse: () => void } | null>(null);

/** Opens the file dialog of the FeedUpload around it. A phone shows only the plus. */
export function UploadButton() {
  const { t } = useUi(), upload = useContext(UploadContext);
  if (!upload) throw new Error("UploadButton belongs inside FeedUpload");
  return <Tooltip side="bottom" label={t("Upload a file. Drop a folder on the page, or zip it.")}>
    <Button data-ui-action="upload" variant="primary" size="sm" className={triggerClass} disabled={upload.busy} onClick={upload.browse}>
      <Plus size={16} aria-hidden="true" /><span className="max-sm:sr-only">{t("Upload")}</span>
    </Button>
  </Tooltip>;
}

/** Publishes new pages: the state of an upload and what is shown about it. It stays mounted around the library,
    while its buttons come and go with each view. `closed` is for a visitor who cannot publish: nothing takes a drop.
    What a `guest` uploads is always private. */
export function FeedUpload({ write, published, closed, guest, renderJob, children }: PublishActions & { closed?: boolean; guest?: boolean; renderJob: (versionId: string) => ReactNode; children: ReactNode }) {
  const { t, path } = useUi();
  const [uploads] = useState(() => browserUploads(write, t, path("/")));
  const [asking, setAsking] = useState<Picked | null>(null);
  const [sending, setSending] = useState<{ resumable: boolean; done: number; total: number } | null>(null);
  const [previous, setPrevious] = useState<{ answer: (show: boolean | null) => void } | null>(null);
  const [problem, setProblem] = useState<UploadProblem | null>(null);
  const [job, setJob] = useState<string | null>(null);
  const busy = sending !== null;
  const leave = useUploadLeaveGuard(busy, Boolean(sending?.resumable), t);
  const { picker, browseFiles } = useFilePicker(ask);

  function ask(files: Picked) { if (!isEmpty(files)) setAsking(files); }
  async function drop(transfer: DataTransfer) {
    try { ask(await droppedFiles(transfer, t)); } catch (error) { setProblem(problemFrom(error, t("Upload failed"))); }
  }

  async function send(content: Picked) {
    const resumable = packageFor(content)?.source === "archive";
    setJob(null);
    setProblem(null);
    setSending({ resumable, done: 0, total: 0 });
    try {
      const result = await uploads.publish({ content }, {
        progress: (done, total) => setSending({ resumable, done, total }),
        confirmPrevious: () => new Promise(answer => setPrevious({ answer })),
      });
      leave.release();
      // The next page is loading, so the button stays busy.
      if (result && "slug" in result) return published(result.slug);
      if (result) {
        setJob(result.job);
        window.dispatchEvent(new Event("package-job-submitted"));
      }
    } catch (error) { setProblem(problemFrom(error, t("Upload failed"))); }
    setSending(null);
  }

  return <UploadContext value={{ busy, browse: () => browseFiles(PAGES, DOCUMENTS, ARCHIVES, "application/zip") }}>
    {children}
    {picker}
    {!closed && <PageDrop busy={busy} dropped={files => void drop(files)} />}

    {problem?.quota ? <Dialog open size="wide" title={t(quotaTitle(problem.quota))} onOpenChange={open => { if (!open) setProblem(null); }}
      footer={<Button onClick={() => setProblem(null)}>{t("Close")}</Button>}>
      <ProblemNotice problem={problem} titled={false} />
    </Dialog> : (sending || job || problem) && createPortal(<aside className={feedbackClass}>
      {sending && <p className="m-0 flex items-center gap-2 font-medium" role="status"><Loader2 size={16} className="spin flex-none text-(--color-text-secondary)" aria-hidden="true" />{t("Publishing…")}</p>}
      {job && renderJob(job)}
      {sending && sending.total > 0 && <Progress label={t("Uploading…")} value={sending.done} max={sending.total} />}
      {leave.hint}
      {problem && <ProblemNotice problem={problem} />}
    </aside>, document.body)}

    {asking && <UploadConfirmation content={asking} guest={guest} onClose={agreed => { setAsking(null); if (agreed) void send(asking); }} />}
    {previous && <ConfirmDialog title={t("Previous upload found")}
      body={t("This browser cannot verify whether the selected file matches the previous submitted upload. View that task, or upload the selected file as a new task.")}
      confirmLabel={t("View previous task")} cancelLabel={t("Upload selected file")}
      onConfirm={async () => previous.answer(true)} onDismiss={() => { previous.answer(null); setPrevious(null); }}
      onClose={() => { previous.answer(false); setPrevious(null); }} />}
    {leave.dialog}
  </UploadContext>;
}
