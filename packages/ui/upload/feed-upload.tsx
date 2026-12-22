import "./upload-surfaces.css";
import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ClipboardPaste, FileArchive, FileCode2, FileUp, FolderUp, Loader2, Plus, type LucideIcon } from "lucide-react";
import ConfirmDialog from "../confirm-dialog";
import { Button, Dialog, Pressable, Progress } from "../design";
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
    <Pressable data-ui-action={action} role="menuitem" className="upload-menu-item" onClick={open}><Icon size={14} /> {label}</Pressable>;
  const ways = <>
    {way(FileCode2, t("A file (HTML, PDF, Office, zip)"), browseAny, "upload")}
    {way(FolderUp, t("A folder"), browseFolder, "upload")}
    {way(FileArchive, t("An archive (ZIP, RAR, 7z, TAR, TAR.GZ, TGZ)"), () => browseFiles(ARCHIVES), "upload")}
    {way(ClipboardPaste, t("Paste HTML"), () => paste(true))}
    <Link role="menuitem" className="upload-menu-item" href="/?scope=owned&intent=update"><FileUp size={14} aria-hidden="true" /> {t("Update an existing artifact →")}</Link>
    <BookmarkletLink />
  </>;
  function browseAny() { browseFiles(PAGES, DOCUMENTS, ARCHIVES, "application/zip"); }

  const trigger = <>
    <Plus size={16} className="app-upload-icon" aria-hidden="true" /><Plus size={20} className="app-upload-fab-icon" aria-hidden="true" />
    <span className="app-upload-text">{t("Upload")}</span>
  </>;
  return <div className="app-upload">
    {/* A phone has room for one button, so it opens every way in. */}
    {phone ? <MoreMenu label={t("Upload")} iconOnly buttonClassName="home-upload-trigger" buttonContent={trigger} disabled={busy}>{ways}</MoreMenu> : <>
      <Button data-ui-action="upload" variant="ghost" className="home-upload-trigger" disabled={busy} onClick={browseAny}>{trigger}</Button>
      <MoreMenu label={t("More upload options")} iconOnly buttonClassName="home-upload-more" buttonContent={<ChevronDown size={14} aria-hidden="true" />} disabled={busy}>{ways}</MoreMenu>
    </>}
    {picker}
    <PageDrop busy={busy} dropped={files => void drop(files)} />

    {pasting ? <PasteDialog page={pasted} change={setPasted} busy={busy} publish={publishPasted} close={() => paste(false)}>
      {leave.hint}
      {problem && <ProblemNotice problem={problem} />}
    </PasteDialog> : problem?.quota ? <Dialog open size="wide" title={t(quotaTitle(problem.quota))} onOpenChange={open => { if (!open) setProblem(null); }}
      footer={<Button onClick={() => setProblem(null)}>{t("Close")}</Button>}>
      <ProblemNotice problem={problem} titled={false} />
    </Dialog> : (sending || job || problem) && createPortal(<aside className="inline-upload-feedback">
      {sending && <p className="inline-upload-status" role="status"><Loader2 size={16} className="spin" aria-hidden="true" />{t("Publishing…")}</p>}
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
