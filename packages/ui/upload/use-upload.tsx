import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Loader2 } from "lucide-react";
import type { ReaderVersion } from "@reslope/contracts/browser";
import { archiveFormat, mediaTag } from "@reslope/contracts/package-contract";
import type { PackageJobStatus } from "@reslope/contracts/package-job";
import type { SharingPolicy } from "@reslope/contracts/sharing-policy";
import { uploadFileKind } from "@reslope/contracts/upload-contract";
import { stageLabel } from "../account/job-stages";
import { cn } from "../cn";
import ConfirmDialog from "../confirm-dialog";
import { Button, Dialog, Progress } from "../design";
import { overlaySurface, smallText } from "../design/overlay";
import { call, siteNow } from "../reader/site-data";
import { useUi } from "../runtime";
import { browserUploads } from "./browser-uploads";
import { droppedFiles, isEmpty, packageFor, type Picked } from "./core/files";
import { UploadProblem } from "./core/problem";
import { ARCHIVES, DOCUMENTS, PAGES, useFilePicker } from "./file-picker";
import { problemFrom, ProblemNotice, quotaTitle } from "./problem-notice";
import { UploadConfirmation } from "./upload-confirmation";
import { useUploadLeaveGuard } from "./upload-leave-guard";

/** The place of the next version, as the person saw it. The server refuses the upload once `after` is no longer the newest. */
export interface VersionPlace { after: string; number: number; official?: number; /** The only file of the newest version, if another file can take its place without an archive around it. */ lone?: string }
export interface NextVersion extends VersionPlace { slug: string; title: string; kind: string }
type ListedVersion = Pick<ReaderVersion, "id" | "number" | "official" | "fileCount"> & { entry?: string; packageMeta?: { files: { path: string }[] } };
interface VersionList { versions: ListedVersion[]; currentVersionId: string | null }

export function nextPlace({ versions, currentVersionId }: VersionList): VersionPlace | undefined {
  if (!currentVersionId) return;
  const newest = versions.find(({ id }) => id === currentVersionId), packed = newest?.packageMeta?.files[0]?.path;
  return { after: currentVersionId, number: (versions[0]?.number ?? 0) + 1, official: versions.find(({ official }) => official)?.number,
    // A page or a document without its archive would arrive as an artifact of another shape.
    lone: newest?.fileCount !== 1 || packed && (uploadFileKind(packed) || archiveFormat(packed)) ? undefined : packed ?? newest.entry };
}

const ONE_PAGE = "This artifact is one HTML file. Choose an HTML file.";
/** What the server lets replace an artifact of each kind. A large page is sent in parts, which makes it a folder with one file. */
const REPLACEMENTS: Record<string, { accept: string; refusal: string }> = {
  single: { accept: ".html", refusal: ONE_PAGE },
  page: { accept: `.html,${ARCHIVES}`, refusal: ONE_PAGE },
  document: { accept: DOCUMENTS, refusal: "This artifact is a document. Choose a PDF, PowerPoint or Word file." },
  folder: { accept: ARCHIVES, refusal: "This artifact is a folder. Choose a ZIP, RAR, 7z or TAR archive of it." },
};
export const MEDIA = { img: ".png,.jpg,.jpeg,.gif,.webp,.avif,.svg", video: ".mp4,.mov,.webm", audio: ".mp3,.m4a,.ogg,.wav" };
export function replacing({ kind, lone }: NextVersion): { accept: string; refusal: string } {
  if (kind !== "folder" || !lone) return REPLACEMENTS[kind];
  if (/\.html?$/i.test(lone)) return REPLACEMENTS.page;
  const media = mediaTag(lone), ending = lone.match(/\.[^./]+$/)?.[0].toLowerCase();
  return { accept: [media ? MEDIA[media] : ending, ARCHIVES].filter(Boolean).join(), refusal: "This artifact is one file. Choose a file of the same kind, or an archive." };
}

const feedbackClass = cn("inline-upload-feedback fixed end-4 bottom-[calc(var(--reader-bottom-end,--spacing(0))_+_--spacing(4)+env(safe-area-inset-bottom,--spacing(0)))] z-(--layer-overlay) grid w-max max-w-[min(--spacing(110),calc(100%_-_--spacing(8)))] gap-2 p-3 text-base/6 sm:text-sm/5",
  // A problem alone is its own card.
  "has-[>.ds-banner:only-child]:border-0 has-[>.ds-banner:only-child]:p-0", overlaySurface);

type Question = { content: Picked; asTemplate?: boolean; version?: NextVersion; overtaken?: boolean; /** The access the person agreed to. */ access?: string; /** It is no longer what the person agreed to. */ changed?: boolean };

/** Uploads a new artifact or the next version of one: the choice of a file, the question, the progress and the outcome.
    `published` is only called while this page is still open. */
export function useUpload({ request, guest, account, published, renderJob, finalFocus }: {
  request: typeof fetch; guest?: boolean; /** The person signed in, null for nobody. Without it no upload is remembered. */ account?: string | null; published: (slug: string, version?: NextVersion, asTemplate?: boolean) => void; renderJob?: (versionId: string) => ReactNode;
  /** What gets the keyboard back from the question, when the button that began the upload may be gone. */
  finalFocus?: RefObject<HTMLElement | null>;
}) {
  const { t, path } = useUi();
  const person = useRef(account);
  const [uploads] = useState(() => browserUploads(request, t, path("/"), () => person.current));
  const [asking, setAsking] = useState<Question | null>(null);
  const [sending, setSending] = useState<{ resumable: boolean; done: number; total: number; job?: PackageJobStatus } | null>(null);
  const [previous, setPrevious] = useState<{ answer: (show: boolean | null) => void } | null>(null);
  const [stopped, setStopped] = useState<{ problem: UploadProblem; sent?: Question } | null>(null);
  const [job, setJob] = useState<string | null>(null);
  const target = useRef<NextVersion | "template">(undefined), report = useRef<typeof published>(undefined);
  useEffect(() => {
    report.current = published;
    person.current = account;
    return () => { report.current = undefined; };
  });
  const leave = useUploadLeaveGuard(sending !== null && !sending.job, Boolean(sending?.resumable), t);
  const { picker, browseFiles } = useFilePicker(content => ask(target.current === "template" ? { content, asTemplate: true } : { content, version: target.current }));

  function ask(question: Question) {
    const { content: { files }, version } = question;
    const { accept, refusal } = version && replacing(version) || {};
    // A person can choose "All files" in the file dialog.
    if (accept && !accept.split(",").some(ending => files[0].path.toLowerCase().endsWith(ending))) setStopped({ problem: new UploadProblem("refused", t(refusal!)) });
    else if (!isEmpty(question.content)) setAsking(question);
  }
  async function drop(transfer: DataTransfer) {
    try { ask({ content: await droppedFiles(transfer, t) }); } catch (error) { setStopped({ problem: problemFrom(error, t("Upload failed")) }); }
  }

  /** Someone else's version is never replaced unasked, and other readers are never let in unasked: the same file gets the question again, with its place of now. */
  async function askAgain({ content, version }: Question, changed: boolean) {
    if (!version) return setAsking({ content, changed });
    const [list, now] = await Promise.all([call<VersionList>(request, `/api/v1/artifacts/${encodeURIComponent(version.slug)}/versions`, "").catch(() => null), siteNow(request, version.slug)]);
    const place = list && nextPlace(list);
    if (!place && !changed) throw new UploadProblem("refused", t("Someone else published a new version. Try again to continue after it."));
    setAsking({ content, version: { ...version, ...place, title: now?.title ?? version.title }, changed, overtaken: place ? place.after !== version.after : false });
  }

  async function send(question: Question) {
    const { content, version, access, asTemplate } = question;
    const resumable = !version && packageFor(content)?.source === "archive";
    setJob(null);
    setStopped(null);
    setSending({ resumable, done: 0, total: 0 });
    try {
      const result = await uploads.publish({ content, ...(asTemplate ? { start: "private" } : { access }), version: version && { slug: version.slug, expected: version.after } }, {
        progress: (done, total) => setSending({ resumable, done, total }),
        processing(next) {
          leave.release();
          setSending({ resumable, done: 0, total: 0, job: next });
          window.dispatchEvent(new Event("package-job-submitted"));
        },
        confirmPrevious: () => new Promise(answer => setPrevious({ answer })),
      });
      leave.release();
      if (version) report.current?.(version.slug, version);
      // The next page is loading, so the button stays busy.
      else if (result && "slug" in result) return report.current?.(result.slug, undefined, asTemplate);
      else if (result) {
        setJob(result.job);
        window.dispatchEvent(new Event("package-job-submitted"));
      }
    } catch (error) {
      const problem = problemFrom(error, t(version ? "Could not confirm the new version. Try again to check." : "Upload failed"));
      try {
        if (asTemplate || problem.kind !== "access" && (!version || problem.kind !== "conflict")) throw problem;
        await askAgain(question, problem.kind === "access");
      } catch (left) { setStopped({ problem: left as UploadProblem, sent: question }); }
    }
    setSending(null);
  }

  const problem = stopped?.problem, close = () => setStopped(null);
  const again = stopped?.sent && (() => void send(stopped.sent!));
  return {
    /** After an unknown outcome a new version can only be tried again, or it could be published twice. */
    busy: sending !== null || Boolean(stopped?.sent?.version) && problem?.kind === "unknown",
    browse(destination?: NextVersion | "template") {
      target.current = destination;
      const version = destination === "template" ? undefined : destination;
      browseFiles(version ? replacing(version).accept : [PAGES, DOCUMENTS, ARCHIVES, "application/zip"].join());
    },
    drop,
    view: <>
      {picker}
      {problem?.quota ? <Dialog open size="wide" title={t(quotaTitle(problem.quota))} onOpenChange={open => { if (!open) close(); }}
        footer={<><Button onClick={close}>{t("Close")}</Button><Button onClick={again}>{t("Try again")}</Button></>}>
        <ProblemNotice problem={problem} titled={false} />
      </Dialog> : (sending || job || problem) && createPortal(<aside className={feedbackClass}>
        {sending && <p className="m-0 flex items-center gap-2 font-medium" role="status"><Loader2 size={16} className="spin flex-none text-(--color-text-secondary)" aria-hidden="true" />{t(sending.job ? stageLabel(sending.job) : "Publishing…")}</p>}
        {job && renderJob?.(job)}
        {sending && sending.total > 0 && <Progress label={t("Uploading…")} value={sending.done} max={sending.total} />}
        {leave.hint}
        {sending?.job && <p className={cn("m-0 text-(--color-text-secondary)", smallText)}>{t("You can leave this page. If this fails, Settings shows the upload.")}</p>}
        {problem && <ProblemNotice problem={problem} again={again} close={close} />}
      </aside>, document.body)}

      {asking && <UploadConfirmation {...asking} guest={guest} account={account} finalFocus={finalFocus} onClose={(agreed, access) => { setAsking(null); if (agreed) void send({ ...asking, access }); }} />}
      {previous && <ConfirmDialog title={t("Previous upload found")}
        body={t("This browser cannot tell whether you sent this file before. Look at the earlier upload, or send the file as a new one.")}
        confirmLabel={t("View previous task")} cancelLabel={t("Upload selected file")}
        onConfirm={async () => previous.answer(true)} onDismiss={() => { previous.answer(null); setPrevious(null); }}
        onClose={() => { previous.answer(false); setPrevious(null); }} />}
      {leave.dialog}
    </>,
  };
}
