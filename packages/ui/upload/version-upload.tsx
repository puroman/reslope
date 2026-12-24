import { useEffect, useState } from "react";
import { CircleCheck, FileUp, Loader2, TriangleAlert } from "lucide-react";
import type { PackageJobStatus } from "@reslope/contracts/package-job";
import { packageStages } from "../account/job-stages";
import { cn } from "../cn";
import { Banner, Button, ButtonLink, Checkbox, Dialog, Progress } from "../design";
import { smallText } from "../design/overlay";
import { withShareContext } from "../editor/links";
import { OFFICIAL_CHANGED } from "../reader/site-data";
import { useUi } from "../runtime";
import { browserUploads } from "./browser-uploads";
import { droppedFiles, isEmpty, packageFor, sizeOf, type Picked } from "./core/files";
import { UploadProblem } from "./core/problem";
import type { Published } from "./core/publish";
import { ARCHIVES, DOCUMENTS, PAGES, useFilePicker } from "./file-picker";
import { problemFrom, ProblemNotice } from "./problem-notice";
import { checkLabel } from "./upload-confirmation";
import { useUploadLeaveGuard } from "./upload-leave-guard";

export type UploadTarget = { slug: string; title: string; kind: string; canOfficial: boolean };

/** Uploads a new version of an artifact, unless someone else published one after this dialog opened. */
export default function VersionUpload({ target: { slug, title, kind, canOfficial }, onClose, onPublished, request }: {
  target: UploadTarget; onClose: () => void; onPublished: () => void; request: typeof fetch;
}) {
  const { t, path } = useUi();
  const [uploads] = useState(() => browserUploads(request, t, path("/")));
  const [open, setOpen] = useState(true);
  const [current, setCurrent] = useState<string | null>(null), [loading, setLoading] = useState(true);
  const [files, setFiles] = useState<Picked>({ files: [] }), [official, setOfficial] = useState(false);
  const [percent, setPercent] = useState<number | null>(null), [job, setJob] = useState<PackageJobStatus | null>(null);
  const [problem, setProblem] = useState<UploadProblem | null>(null), [conflict, setConflict] = useState(false);
  const [version, setVersion] = useState<string | null>(null);

  // After an unknown outcome only the same upload may be repeated, so the form stays locked.
  const busy = percent !== null, unclear = problem?.kind === "unknown", locked = busy || unclear;
  const canClose = !busy || job !== null, isDocument = kind === "document";
  // The server lets an archive or a folder replace only a folder artifact.
  const isPage = kind === "single";
  const leave = useUploadLeaveGuard(!canClose, false, t);
  const { picker, browseFiles, browseFolder } = useFilePicker(choose);

  async function load() {
    setLoading(true);
    try {
      const response = await request(`/api/v1/artifacts/${slug}/versions`), { currentVersionId } = await response.json();
      if (!response.ok || !currentVersionId) throw new Error();
      setCurrent(currentVersionId);
      setConflict(false);
      setProblem(null);
    } catch { setProblem(new UploadProblem("refused", t("Could not load the current version. Try again."))); }
    setLoading(false);
  }
  useEffect(() => {
    // The parent makes a new dialog for each artifact, so this runs once.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function choose(next: Picked) { setFiles(next); setProblem(null); }
  async function drop(transfer: DataTransfer) {
    if (locked) return;
    try {
      const next = await droppedFiles(transfer, t);
      if (isPage && packageFor(next)) throw new UploadProblem("refused", t("This artifact is one HTML file, so a folder or an archive cannot replace it. Choose one HTML file."));
      choose(next);
    } catch (error) { setProblem(problemFrom(error, t("Upload failed"))); }
  }
  async function send(expected: string) {
    setProblem(null);
    setJob(null);
    setPercent(0);
    try {
      const result = await uploads.publish({ content: files, official, version: { slug, expected } }, {
        progress: (done, total) => setPercent(Math.round(done / total * 100)),
        processing(next) { leave.release(); setJob(next); window.dispatchEvent(new Event("package-job-submitted")); },
      }) as Published;
      leave.release();
      setVersion(result.versionId);
      window.dispatchEvent(new Event(OFFICIAL_CHANGED));
      onPublished();
    } catch (error) {
      const next = problemFrom(error, t("Uploading the new version failed"));
      if (next.kind === "conflict") setConflict(true); else setProblem(next);
      if (next.kind !== "unknown") setJob(null);
    }
    setPercent(null);
  }

  const reader = (version?: string) => path(withShareContext(`/s/${slug}${version ? `?version=${encodeURIComponent(version)}` : ""}`));
  const close = () => { if (canClose) setOpen(false); };
  const shell = { open, size: "wide" as const, disablePointerDismissal: true, closeDisabled: !canClose,
    description: t("The link, sharing settings and previous versions are preserved."),
    onOpenChange: (next: boolean) => { if (!next) close(); }, onOpenChangeComplete: (next: boolean) => { if (!next) onClose(); } };
  if (version) return <Dialog {...shell} title={t("New version published")} footer={<>
    <Button onClick={close}>{t("Done")}</Button>
    <ButtonLink variant="primary" href={reader(version)}>{t("View new version")}</ButtonLink>
  </>}>
    <Banner tone="success" announce="polite" icon={<CircleCheck size={16} />} title={title}>
      {t(official ? "The new version is now official." : "The official version has not changed.")}
    </Banner>
  </Dialog>;

  const names = files.files.slice(0, 3).map(file => file.path).join(" · ");
  return <Dialog {...shell} title={t("Upload new version")} footer={<>
    <Button disabled={!canClose} onClick={close}>{t(job ? "Close" : "Cancel")}</Button>
    {current ? <Button variant="primary" disabled={busy || conflict || isEmpty(files)} onClick={() => void send(current)}>{t(busy ? "Uploading…" : unclear ? "Retry upload" : "Publish new version")}</Button>
      : <Button disabled={loading} onClick={() => void load()}>{t(loading ? "Loading…" : "Retry")}</Button>}
  </>}>
    {leave.dialog}
    <strong className="font-semibold">{title}</strong>
    <div className="version-file-picker grid justify-items-center gap-1 rounded-xl border border-dashed border-(--color-border-strong) bg-muted px-3 py-5 text-center wrap-anywhere" onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); void drop(event.dataTransfer); }}>
      <FileUp className="mb-1 size-5 text-muted-foreground" aria-hidden="true" />
      <p className="m-0 font-medium">{names ? t("{count} files selected", { count: files.files.length }) : t("Choose the complete new version")}</p>
      {names && <small className={cn("text-muted-foreground", smallText)}>{names} · {(sizeOf(files) / 2 ** 20).toFixed(1)} MB</small>}
      <div className="mt-3 flex flex-wrap justify-center gap-2">
        <Button className="whitespace-normal" disabled={locked} onClick={() => isDocument ? browseFiles(DOCUMENTS) : isPage ? browseFiles(PAGES) : browseFiles(PAGES, ARCHIVES)}>{t(isPage ? "Choose file" : isDocument ? "Choose PDF / PowerPoint / Word" : "Choose file / ZIP / RAR / 7z / TAR / TAR.GZ / TGZ")}</Button>
        {!isDocument && !isPage && <Button disabled={locked} onClick={browseFolder}>{t("Choose folder")}</Button>}
      </div>
    </div>
    {picker}
    <div className={cn("grid gap-1 text-(--color-text-secondary)", smallText)}>
      {!isPage && <p className="m-0">{t("To preserve empty folders reliably, upload an archive.")}</p>}
      <p className="m-0">{t("This replaces the complete content. Old files missing from this upload will not be included.")}</p>
    </div>
    {canOfficial && <label className={checkLabel}><Checkbox checked={official} disabled={locked} onChange={event => setOfficial(event.target.checked)} /> {t("Set as official version after uploading")}</label>}
    {job && <div role="status" className="grid gap-1">
      <p className="m-0 font-medium">{t(packageStages[job.stage] || "Waiting to process")}{job.totalFiles !== null && ` · ${job.processedFiles} / ${job.totalFiles}`}</p>
      <p className={cn("m-0 text-(--color-text-secondary)", smallText)}>{t("You can leave this page and check progress on your Account page. Existing versions remain available.")}</p>
    </div>}
    {!canClose && <div role="status" className="grid gap-2">
      <p className="m-0 flex items-center gap-2 font-medium"><Loader2 size={16} className="spin flex-none text-(--color-text-secondary)" /> {t(percent! >= 100 ? "Preparing the directory and publishing…" : "Uploading…")} {percent! > 0 && `${percent}%`}</p>
      <Progress label={t("Uploading…")} value={percent || undefined} />
    </div>}
    {problem && <ProblemNotice problem={problem} />}
    {conflict && <Banner tone="warning" announce="assertive" icon={<TriangleAlert size={16} />}>
      <p className="m-0">{t("A newer version was published while you were choosing files. Review it before continuing.")}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" className="whitespace-normal" disabled={loading} onClick={() => void load()}>{t("Use the latest version as the new starting point")}</Button>
        <ButtonLink size="sm" variant="ghost" target="_blank" rel="noreferrer" href={reader()}>{t("View artifact")}</ButtonLink>
      </div>
    </Banner>}
  </Dialog>;
}
