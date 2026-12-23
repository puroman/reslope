import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ClipboardPaste, FileArchive, FileCode2, FileUp, FolderUp, Loader2, Plus, type LucideIcon } from "lucide-react";
import { cn } from "../cn";
import ConfirmDialog from "../confirm-dialog";
import { Button, ButtonLink, Dialog, Progress } from "../design";
import { overlaySurface } from "../design/overlay";
import MoreMenu from "../more-menu";
import { useUi } from "../runtime";
import { usePhone } from "../use-phone";
import BookmarkletLink from "./bookmarklet-link";
import { browserUploads } from "./browser-uploads";
import { droppedFiles, isEmpty, packageFor, type Picked } from "./core/files";
import { UploadProblem } from "./core/problem";
import type { Upload } from "./core/publish";
import { ARCHIVES, DOCUMENTS, PAGES, useFilePicker } from "./file-picker";
import { PageDrop } from "./page-drop";
import { PasteDialog } from "./paste-dialog";
import { problemFrom, ProblemNotice, quotaTitle } from "./problem-notice";
import type { PublishActions } from "./publish-actions";
import { UploadConfirmation, type UploadChoice } from "./upload-confirmation";
import { useUploadLeaveGuard } from "./upload-leave-guard";

/* On a phone the button floats, as in every phone collection. The width decides, because the server cannot know
   that it draws for a phone. While cards are being selected the selection bar owns the bottom edge. */
const triggerClass = cn("home-upload-trigger inline-flex items-center justify-center",
  "max-sm:fixed max-sm:end-[calc(1rem+env(safe-area-inset-right,0px))] max-sm:bottom-[calc(1rem+env(safe-area-inset-bottom,0px))] max-sm:z-(--layer-sticky)",
  "max-sm:size-13 max-sm:rounded-full max-sm:bg-primary max-sm:text-primary-foreground max-sm:shadow-(--shadow-lg) max-sm:hover:bg-primary/90 max-sm:hover:text-primary-foreground",
  "disabled:opacity-64 max-sm:in-[.app-shell:has(.lib-selbar)]:hidden");
const moreClass = "home-upload-more inline-flex h-7 w-6 items-center justify-center rounded-lg text-(--color-text-secondary) hover:bg-accent hover:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground disabled:opacity-64 max-sm:hidden";
const feedbackClass = cn("inline-upload-feedback fixed end-4 bottom-[calc(1rem+env(safe-area-inset-bottom,0px))] z-(--layer-overlay) grid w-max max-w-[min(27.5rem,calc(100%-2rem))] gap-2 p-3 text-base/6 sm:text-sm/5",
  // Above the floating button.
  "max-sm:bottom-[calc(5rem+env(safe-area-inset-bottom,0px))]",
  // A problem alone is its own card.
  "has-[>.ds-banner:only-child]:border-0 has-[>.ds-banner:only-child]:p-0", overlaySurface);

type NewPage = Pick<Upload, "content" | "title">;

/** The upload button of the feed: every way to publish a new page, and what happens to it afterwards. */
export function FeedUpload({ write, published, renderJob }: PublishActions & { renderJob: (versionId: string) => ReactNode }) {
  const { t, path, Link } = useUi(), phone = usePhone();
  const [uploads] = useState(() => browserUploads(write, t, path("/")));
  const [asking, setAsking] = useState<NewPage | null>(null);
  const [sending, setSending] = useState<{ resumable: boolean; done: number; total: number } | null>(null);
  const [previous, setPrevious] = useState<{ answer: (show: boolean | null) => void } | null>(null);
  const [problem, setProblem] = useState<UploadProblem | null>(null);
  const [job, setJob] = useState<string | null>(null);
  const [pasting, setPasting] = useState(false), [pasted, setPasted] = useState({ title: "", html: "" });
  const busy = sending !== null;
  const leave = useUploadLeaveGuard(busy, Boolean(sending?.resumable), t);
  const { picker, browseFiles, browseFolder } = useFilePicker(ask);

  function ask(files: Picked) { if (!isEmpty(files)) setAsking({ content: files }); }
  async function drop(transfer: DataTransfer) {
    try { ask(await droppedFiles(transfer, t)); } catch (error) { setProblem(problemFrom(error, t("Upload failed"))); }
  }
  function paste(open: boolean) { setPasting(open); setProblem(null); }
  function publishPasted() {
    if (pasted.html.trim()) setAsking({ content: pasted.html, title: pasted.title.trim() });
    else setProblem(new UploadProblem("refused", t("Paste some HTML first")));
  }

  async function send(page: NewPage, choice: UploadChoice) {
    const resumable = typeof page.content !== "string" && packageFor(page.content)?.source === "archive";
    setJob(null);
    setProblem(null);
    setSending({ resumable, done: 0, total: 0 });
    try {
      const result = await uploads.publish({ ...page, ...choice }, {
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

  const way = (Icon: LucideIcon, label: string, open: () => void, action?: "upload") =>
    <Button data-ui-action={action} role="menuitem" variant="menu" onClick={open}><Icon size={16} aria-hidden="true" /> {label}</Button>;
  const ways = <>
    {way(FileCode2, t("A file (HTML, PDF, Office, zip)"), browseAny, "upload")}
    {way(FolderUp, t("A folder"), browseFolder, "upload")}
    {way(FileArchive, t("An archive (ZIP, RAR, 7z, TAR, TAR.GZ, TGZ)"), () => browseFiles(ARCHIVES), "upload")}
    {way(ClipboardPaste, t("Paste HTML"), () => paste(true))}
    <ButtonLink component={Link} role="menuitem" variant="menu" href="/?scope=owned&intent=update"><FileUp size={16} aria-hidden="true" /> {t("Update an existing artifact →")}</ButtonLink>
    <BookmarkletLink />
  </>;
  function browseAny() { browseFiles(PAGES, DOCUMENTS, ARCHIVES, "application/zip"); }

  const trigger = <>
    <Plus className="size-4 max-sm:size-5" aria-hidden="true" /><span className="sr-only">{t("Upload")}</span>
  </>;
  return <div className="app-upload inline-flex flex-none items-center">
    {/* A phone has room for one button, so it opens every way in. */}
    {phone ? <MoreMenu label={t("Upload")} iconOnly buttonClassName={triggerClass} buttonContent={trigger} disabled={busy}>{ways}</MoreMenu> : <>
      <Button data-ui-action="upload" variant="ghost" size="sm" iconOnly aria-label={t("Upload")} className={triggerClass} disabled={busy} onClick={browseAny}>{trigger}</Button>
      <MoreMenu label={t("More upload options")} iconOnly buttonClassName={moreClass} buttonContent={<ChevronDown size={14} aria-hidden="true" />} disabled={busy}>{ways}</MoreMenu>
    </>}
    {picker}
    <PageDrop busy={busy} dropped={files => void drop(files)} />

    {pasting ? <PasteDialog page={pasted} change={setPasted} busy={busy} publish={publishPasted} close={() => paste(false)}>
      {leave.hint}
      {problem && <ProblemNotice problem={problem} />}
    </PasteDialog> : problem?.quota ? <Dialog open size="wide" title={t(quotaTitle(problem.quota))} onOpenChange={open => { if (!open) setProblem(null); }}
      footer={<Button onClick={() => setProblem(null)}>{t("Close")}</Button>}>
      <ProblemNotice problem={problem} titled={false} />
    </Dialog> : (sending || job || problem) && createPortal(<aside className={feedbackClass}>
      {sending && <p className="m-0 flex items-center gap-2 font-medium" role="status"><Loader2 size={16} className="spin flex-none text-(--color-text-secondary)" aria-hidden="true" />{t("Publishing…")}</p>}
      {job && renderJob(job)}
      {sending && sending.total > 0 && <Progress label={t("Uploading…")} value={sending.done} max={sending.total} />}
      {leave.hint}
      {problem && <ProblemNotice problem={problem} />}
    </aside>, document.body)}

    {asking && <UploadConfirmation onClose={choice => { setAsking(null); if (choice) void send(asking, choice); }} />}
    {previous && <ConfirmDialog title={t("Previous upload found")}
      body={t("This browser cannot verify whether the selected file matches the previous submitted upload. View that task, or upload the selected file as a new task.")}
      confirmLabel={t("View previous task")} cancelLabel={t("Upload selected file")}
      onConfirm={async () => previous.answer(true)} onDismiss={() => { previous.answer(null); setPrevious(null); }}
      onClose={() => { previous.answer(false); setPrevious(null); }} />}
    {leave.dialog}
  </div>;
}
