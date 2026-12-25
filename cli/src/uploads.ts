/** `reslope uploads`: what was sent and not yet published, or failed; another try; giving up; and sending from another machine. */
import { InvalidArgumentError, Option } from "commander";
import { quote, reads } from "./arguments.js";
import type { Session } from "./cli.js";
import type { AccessLevel, OpenUpload, PackageJob, ReslopeClient, VersionResult } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { answer, CliError, EXIT, usage } from "./outcome.js";
import { mb } from "./publish.js";
import { publicationId } from "./recovery.js";

const LISTED = "The list has the last 50 folders and archives that were submitted, until they expire. An upload that is still open is not in it: use reslope uploads status ID.";
const ALL_LISTED = "The list has your last 50 open uploads and the last 50 folders and archives that were submitted, until they expire. One submitted while the list was read can be missing: reslope uploads status ID shows it.";
const ARCHIVE = /\.(zip|rar|7z|tar|tar\.gz|tgz)$/i;
const isArchiveName = (name: string) => ARCHIVE.test(name) && name.length <= 255 && !/[\\/\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(name);
const when = (ms: number | null) => ms === null ? "?" : new Date(ms).toISOString();
/** Always in quotes, for a shell on another machine. */
const word = (text: string) => "'" + text.replaceAll("'", "'\\''") + "'";

const artifactView = (c: ReslopeClient, { slug, title, kind, versionId, url }: Partial<VersionResult>) =>
  ({ slug: slug ?? null, title: title ?? null, kind: kind ?? null, versionId: versionId ?? null, url: url ? c.absolute(url) : null });
/** What the publication should have set besides the content. */
function unsaved(result: Partial<VersionResult> & { tagsError?: string; previewError?: string }) {
  const { visibilityError, descriptionError, tagsError, previewError } = result;
  return Object.entries({ "main-link access": visibilityError, description: descriptionError, tags: tagsError, preview: previewError })
    .flatMap(([name, error]) => error ? [name + ": " + error] : []);
}

/** The same fields for every upload. */
function uploadView(c: ReslopeClient, id: string, upload: PackageJob | OpenUpload) {
  const open = upload.status === "uploading" ? upload : undefined, job = upload.status === "uploading" ? undefined : upload;
  const parts = open?.partialFiles?.filter(part => !part.finalized) ?? [], bytes = (rows: { bytes: number }[]) => rows.reduce((sum, row) => sum + row.bytes, 0);
  return {
    id, status: upload.status, stage: job?.stage ?? null, processedFiles: job?.processedFiles ?? null, totalFiles: job?.totalFiles ?? null,
    attempts: job?.attempts ?? null, retryable: job?.status === "failed" && !!job.retryable, reason: job?.error ?? null,
    // null: the server does not say, as for every submitted upload.
    source: open?.source === null ? "files" : open?.source ?? null, name: open?.name ?? null,
    title: upload.title ?? null, replaces: upload.targetSlug ?? null,
    receivedFiles: open ? open.receivedFiles ?? open.files.length + parts.filter(part => part.sealed).length : null,
    receivedBytes: open ? open.receivedBytes ?? bytes(open.files) + bytes(parts.flatMap(part => part.chunks)) : null,
    unfinishedFiles: open && (open.partialFiles || open.source === undefined) ? parts.filter(part => !part.sealed).length : null, // Not in the list.
    artifact: job?.result ? artifactView(c, job.result) : null, // Access and description come after the content, so before the end nobody knows.
    notSaved: job?.result ? unsaved(job.result) : null, expiresAt: upload.expiresAt ?? null,
  };
}
type UploadView = ReturnType<typeof uploadView>;
/** One archive, received in full. An older server does not say what it is: there it can also be the first file of a folder. */
const hasArchive = ({ source, receivedFiles, files, partialFiles = [] }: OpenUpload) => source !== undefined ? source === "archive" && !!receivedFiles
  : files.length ? files.length === 1 && files[0].relpath === "original" : partialFiles.length === 1 && partialFiles[0].path === "original" && !!partialFiles[0].sealed;

export function uploading({ program, io, client, emit, json, next, repair, confirmation }: Session) {
  const say = (lines: string[]) => lines.forEach(line => io.out(oneLine(line)));
  const progress = (line: string) => { if (!json()) io.err(oneLine(line)); };
  const statusOf = (id: string, flag = "") => next("uploads status" + flag, id);
  const uploads = program.command("uploads").description(t("See what became of an upload, try a failed one again, give one up, or let another machine send the files"));
  const uploadId = t("upload ID, as publish or uploads list prints it");

  /** For 404. The server answers the same for an ID of somebody else. */
  function gone(id: string, error: unknown) {
    const { status, code } = answer(error) ?? {};
    if (status !== 404) return error;
    if (code === "site_not_found") return new CliError(t("Upload {id} was published, and that artifact is no longer there.", { id }), EXIT.failed, { code: "artifact_gone", denied: false });
    return new CliError(t("Your account has no upload with the ID {id} on this server. An open upload is gone once it was published, cancelled or has expired.", { id }), EXIT.failed, { code: "upload_not_found", cause: error });
  }
  const look = (c: ReslopeClient, id: string) => c.packageStatus(id).catch(error => { throw gone(id, error); });

  /** Without a clear answer nobody knows what the server did. Looking is always safe, repeating is not. */
  function unclear(id: string, error: unknown, flag = "") {
    const status = answer(error)?.status;
    if (error instanceof CliError || status !== undefined && status < 500 && status !== 408) return error;
    const reason = status === undefined ? error instanceof Error ? error.message : String(error) : "HTTP " + status, command = statusOf(id, flag);
    return new CliError(t("No clear answer about upload {id} ({reason}). The server may have done it or not. Look first: {command}", { id, reason, command }), EXIT.failed, { code: "not_confirmed", next: command });
  }

  /** What helps after a failure. */
  function remedy(id: string, retryable: boolean) {
    if (!retryable) return { text: t("The server will not try this upload again. Solve what it reports, then publish the files again.") };
    const { line, next } = repair("uploads retry", id);
    return { text: t("Try again without sending the files again: {line}", { line }), next };
  }
  function failure(id: string, { error, retryable }: PackageJob, told = false) {
    const { text, next } = remedy(id, retryable);
    return new CliError(t("Upload {id} failed: {reason}\n{text}", { id, reason: error || t("no reason given"), text }), EXIT.failed, { code: "upload_failed", next, told });
  }

  const advance = ({ stage, processedFiles, totalFiles }: UploadView) => [stage, processedFiles === null || totalFiles === null ? "" : t("{done} of {total} files", { done: processedFiles, total: totalFiles })].filter(Boolean).join(", ");
  const received = ({ receivedFiles, receivedBytes }: UploadView) => receivedFiles === null ? [] : [t("received: {bytes} bytes; {files} files are complete", { files: receivedFiles, bytes: receivedBytes ?? 0 })];
  function show(view: UploadView, advise = true) {
    const { id, status, source, name, reason, title, replaces, artifact, notSaved, expiresAt, unfinishedFiles, attempts } = view;
    say([
      t("Upload {id}: {status}", { id, status }),
      ...source === null ? [] : ["  " + t("sent as: {source}", { source: name === null ? source : source + " " + name })],
      ...title === null ? [] : ["  " + t("title: {title}", { title })],
      ...replaces === null ? [] : ["  " + t("replaces the content of: {slug}", { slug: replaces })],
      ...status === "queued" || status === "processing" ? ["  " + t("progress: {progress}", { progress: advance(view) })] : [],
      ...attempts !== null && attempts > 1 ? ["  " + t("attempts: {n}", { n: attempts })] : [],
      ...received(view).map(line => "  " + line),
      ...unfinishedFiles ? ["  " + t("not received in full: {n} files", { n: unfinishedFiles })] : [],
      ...reason === null ? [] : ["  " + t("reason: {reason}", { reason })],
      ...status === "failed" && advise ? ["  " + remedy(id, view.retryable).text] : [],
      ...artifact ? ["  " + t("artifact: {url} ({slug}, version {version})", { url: artifact.url ?? "?", slug: artifact.slug ?? "?", version: artifact.versionId ?? "?" })] : [],
      ...missed(notSaved),
      ...expiresAt === null ? [] : ["  " + t("expires: {date}", { date: when(expiresAt) })],
    ]);
  }
  const missed = (notSaved: string[] | null) => (notSaved ?? []).map(line => "  " + t("not saved with it: {line}", { line }));
  /** Whoever published a newer version since may want other access, so this only leads to a look at it. */
  function partly({ slug, versionId }: { slug: string | null; versionId: string | null }, notSaved: string[], told = false) {
    const values = { slug: slug ?? "?", version: versionId ?? "?", list: notSaved.join(", "), info: next("info", slug ?? "?"), access: next("access", slug ?? "?") };
    return new CliError(t("The content was published as {slug}, version {version}, but not everything that came with it was saved ({list}). Do not publish it again. There may be a newer version by now, so look before you change anything: {info} and {access}", values), EXIT.partly, { next: values.info, told });
  }
  /** Shows an upload. With `strict`, the exit code says how it ended. */
  function report(c: ReslopeClient, id: string, upload: PackageJob | OpenUpload, strict: boolean) {
    const view = uploadView(c, id, upload);
    emit(view, () => show(view));
    if (!strict) return;
    if (upload.status === "uploading") throw new CliError(t("Upload {id} was not submitted, so there is nothing to wait for.", { id }), EXIT.failed, { code: "not_submitted" });
    if (upload.status === "failed") throw failure(id, upload, true);
    if (view.artifact && view.notSaved?.length) throw partly(view.artifact, view.notSaved);
  }
  const settled = (c: ReslopeClient, id: string) => c.settledPackage(id, progress).catch(error => { throw unclear(id, gone(id, error), " --wait"); });

  reads(uploads.command("list")).description(t("List your uploads that are still open, and the folders and archives you submitted lately, with their state and why one failed"))
    .addHelpText("after", t(ALL_LISTED) + " " + t("An older server lists only what was submitted; --json and an empty list say so."))
    .action(async () => {
      const c = client(), complete = (await c.features()).includes("upload-list"), note = t(complete ? ALL_LISTED : LISTED);
      const [{ jobs }, { uploads: open }] = await Promise.all([c.uploadJobs(), complete ? c.openUploads() : { uploads: [] }]);
      const submitted = new Set(jobs.map(job => job.versionId)), rows = [...jobs.map(job => uploadView(c, job.versionId, job)),
        ...open.filter(row => !submitted.has(row.versionId)).map(row => uploadView(c, row.versionId, { ...row, status: "uploading", files: [] }))];
      // Every upload expires the same time after it was opened, submitted or not.
      if (complete) rows.sort((a, b) => (b.expiresAt ?? 0) - (a.expiresAt ?? 0));
      emit({ uploads: rows, note }, () => {
        if (!rows.length) say([t("No uploads."), note]);
        for (const row of rows) io.out([row.id, row.status, row.title ?? row.name ?? "", row.status === "failed" ? (row.retryable ? t("can be retried: {reason}", { reason: row.reason ?? "" }) : row.reason ?? "")
          : row.artifact?.url ?? received(row)[0] ?? advance(row), t("expires {date}", { date: when(row.expiresAt) })].map(oneLine).join("\t"));
      });
    });

  reads(uploads.command("status")).description(t("Show one upload: open, waiting, processed, failed or published, and until when the server keeps it"))
    .argument("<id>", uploadId).option("--wait", t("wait until it is published or failed; exits with 1 if it failed"))
    .addHelpText("after", t("Without --wait the exit code is 0 for every state, also for a failed upload: read status, reason and retryable."))
    .action(async (id: string, { wait }: { wait?: true }) => {
      const c = client();
      report(c, id, await look(c, id).then(upload => wait && upload.status !== "uploading" ? settled(c, id) : upload), !!wait);
    });

  uploads.command("retry").description(t("Try a failed folder or archive again with the files and settings the server still has"))
    .argument("<id>", uploadId).option("--no-wait", t("return once it is waiting for its turn"))
    .addHelpText("after", t("Only for an upload whose status says retryable: true."))
    .action(async (id: string, { wait }: { wait: boolean }) => {
      const c = client(), upload = await look(c, id);
      const refuse = (message: string, command?: string) => { throw new CliError(t(message, { id, command: command ?? "" }), EXIT.failed, { code: "not_failed", next: command }); };
      if (upload.status === "uploading") return refuse("Upload {id} has not failed: it is still open and was never submitted.");
      if (upload.status === "completed") return refuse("Upload {id} has not failed: it is published. See {command}", statusOf(id));
      if (upload.status !== "failed") return refuse("Upload {id} has not failed: the server is working on it. Wait for it with {command}", statusOf(id, " --wait"));
      if (!upload.retryable) throw failure(id, upload);
      const job = await c.retryPackage(id).catch(error => { throw unclear(id, gone(id, error)); });
      if (!job.status) throw unclear(id, new Error(t("the answer was empty")));
      report(c, id, wait ? await settled(c, id) : job, wait);
    });

  uploads.command("cancel").description(t("Give up an open or failed upload. The files that were sent are deleted for good"))
    .argument("<id>", uploadId).option("--dry-run", t("show what would be lost, and cancel nothing")).option("--yes", t("do it without asking"))
    .addHelpText("after", t("Without --yes it asks in a terminal, and stops with exit code 2 elsewhere and with --json. An upload that the server is working on, or that is published, cannot be cancelled. No artifact is changed or deleted."))
    .action(async (id: string, { dryRun, yes }: { dryRun?: true; yes?: true }) => {
      const confirm = confirmation(yes ?? dryRun), c = client(), features = await c.features();
      if (!features.includes("upload-cancel"))
        throw new CliError(t("{base} cannot cancel an upload from the command line: its version is too old. Nothing was cancelled. The upload expires by itself.", { base: c.baseUrl }), EXIT.failed, { code: "not_supported" });
      const upload = await look(c, id), view = uploadView(c, id, upload);
      if (upload.status === "completed") throw new CliError(t("Upload {id} is published as {slug}, so there is nothing to cancel.", { id, slug: view.artifact?.slug ?? "?" }), EXIT.failed, { code: "already_published" });
      if (upload.status === "queued" || upload.status === "processing") {
        const command = statusOf(id, " --wait");
        throw new CliError(t("Upload {id} cannot be cancelled: the server is working on it. See how it ends with {command}", { id, command }), EXIT.failed, { code: "in_progress", next: command });
      }
      const effects = [
        ...upload.status === "failed" ? [t("The files that were sent are deleted for good, so it cannot be tried again."),
          t(features.includes("upload-list") ? "If reslope publish or update sent them, the same command with the same files and the same --operation-key can send them again, up to seven days after the first try."
            : "If reslope publish or update sent them, give it a new --operation-key to send the same files again.")]
          : view.receivedBytes ? [t("What was sent is deleted for good: {bytes} bytes.", { bytes: view.receivedBytes })] : [t("Nothing has been received for it yet.")],
        t("Nobody can send files to it any more, also with a ticket from uploads handoff."), t("An artifact that exists already stays as it is."),
      ];
      const done = (cancelled: boolean) => emit({ id, cancelled, before: view, effects, dryRun }, () =>
        say([...dryRun ? [t("Nothing was sent. This would happen:")] : [], t("Cancelled upload {id}", { id }), ...effects.map(line => "  " + line)]));
      if (dryRun) return done(false);
      await confirm([t("Cancel upload {id}?", { id }), ...effects]);
      const { cancelled } = await c.cancelUpload(id).catch(error => {
        if (answer(error)?.status === 409) throw new CliError(t("Upload {id} was not cancelled: {reason}\nSee where it stands: {command}", { id, reason: (error as Error).message, command: statusOf(id) }), EXIT.changed, { next: statusOf(id) });
        throw unclear(id, error);
      });
      if (cancelled === false) throw new CliError(t("Nothing was cancelled: you have no open upload with the ID {id}. It was published or cancelled before, or it has expired.", { id }), EXIT.failed, { code: "not_open", denied: true });
      if (cancelled !== true) throw unclear(id, new Error(t("the answer was empty")));
      done(true);
    });

  type Receipt = { status: "completed" | "running" | "retryable"; result?: Partial<VersionResult>; expiresAt?: number; upload?: { versionId: string } };
  /** What became of the publication behind a receipt. The upload knows more than its receipt, for as long as the server keeps it. */
  async function publication(c: ReslopeClient, { status, result, expiresAt, upload: holder }: Receipt, sent = holder?.versionId ?? result?.versionId) {
    // An API client can also give a key to the opening of an upload. Its result has nothing but the ID.
    const opened = !!result && result.slug === undefined && !("edits" in result), saved = result && !opened ? artifactView(c, result) : null;
    const upload = sent === undefined ? null : await c.packageStatus(sent).then(row => uploadView(c, sent, row), error => {
      const { status, code } = answer(error) ?? {};
      if (status === 404 && code !== "site_not_found") return null;
      throw error;
    });
    const state = upload?.status === "queued" || upload?.status === "processing" ? "running" : upload && upload.status !== "uploading" ? upload.status
      : saved ? "completed" : upload ? opened ? "open" : status : sent !== undefined && status !== "running" ? "unknown" : status;
    // Only for an upload that the server names as the one that has the key.
    const follow = !holder || state === "completed" ? null : upload?.retryable && repair("uploads retry", holder.versionId).next || statusOf(holder.versionId);
    return { status: state, reason: null, artifact: upload?.artifact ?? saved, notSaved: upload?.notSaved ?? null, upload, expiresAt: expiresAt ?? null, next: follow, other: !saved && status !== "running" };
  }
  type Publication = Omit<Awaited<ReturnType<typeof publication>>, "status" | "reason" | "other"> & { status: string; reason: string | null };
  function outcome({ status, reason, artifact, notSaved, upload }: Publication, other: boolean) {
    const id = upload?.id ?? "", values = { id, url: artifact?.url ?? "?", version: artifact?.versionId ?? "?", list: next("find") };
    const published = t(other ? "Upload {id} was published in another way than with this key: {url} (version {version})" : "Published: {url} (version {version})", values);
    const look = artifact?.slug ? " " + t("Look: {command}", { command: next("access", artifact.slug) }) : "";
    if (status === "completed") return [published, ...notSaved ? [] : [t("The server does not say here whether the access and description that came with it were saved.") + look]];
    if (artifact) return [published, status === "failed" ? t("The rest failed, so the access and description that came with it may not be saved.") + look : t("The server still sets the access and description that came with it.")];
    if (status === "unavailable") return [reason ?? ""];
    if (status === "failed") return [t("The upload failed.")];
    if (status === "open") return [t("It opened upload {id}, which was not submitted yet.", values)];
    if (status === "unknown") return [t("The result is unknown: the upload is no longer there, and it may have been published before. Look for the artifact before you publish anything: {list}", values)];
    if (status === "running") return [upload ? t("The server is working on it.") : t("The server is working on it, or the processing of its files failed. reslope uploads list shows which.")];
    return [t("Nothing is published with this key yet. Repeat the same command with the same files, options and key.")];
  }

  reads(uploads.command("operation")).description(t("Look up what became of a publication by its operation key"))
    .argument("<key>", t("the --operation-key of publish or update, or an Idempotency-Key of the API"))
    .addHelpText("after", t("The server keeps a result for seven days, and an upload for six hours. For a key of publish or update, use the same server address, account, --tenant and --share-token. The same key can stand for two publications: one sent under the key as it is, as update --capabilities without files and the API do, and one of files. Both are shown. Keys of reslope data set are not covered."))
    .action(async (key: string) => {
      const c = client(), problems: unknown[] = [];
      // Looking must not get a first proof, as publishing does.
      if (c.anonymous && !c.proven) throw new CliError(t("Nothing was published without an account from this computer to {base}.", { base: c.baseUrl }), EXIT.failed, { code: "operation_not_found" });
      const find = (name: string): Promise<Receipt | undefined> => c.operationStatus(name).catch(error => {
        if (answer(error)?.code === "operation_not_found") return undefined;
        throw error;
      });
      async function direct() {
        const receipt = await find(key);
        return receipt && publication(c, receipt);
      }
      // What a person gives to publish names several steps on the server: see transfer() in publish.ts.
      async function files() {
        const id = await publicationId(c, key), inline = await find(id + ":inline");
        let found = inline && await publication(c, inline);
        for (let round = 0; found?.status !== "completed" && round < 100; round++) {
          const start = await find(`${id}:start:${round}`);
          if (!start) break;
          const { status, result, expiresAt } = start;
          found = await publication(c, await find(`${id}:commit:${round}`) ?? { status: status === "running" ? status : "retryable", expiresAt }, result?.versionId);
        }
        return found;
      }
      /** One that cannot be read must not hide the other. */
      const unavailable = (error: unknown) => {
        const { status, code, message } = answer(error) ?? {};
        if (status !== 403 && status !== 404 && status !== 410) throw error;
        const gone = code === "site_not_found", reason = gone ? t("The publication with the key {key} was saved, and that artifact is no longer there.", { key }) : message!;
        problems.push(gone ? new CliError(reason, EXIT.failed, { code: "artifact_gone", denied: false }) : error);
        return { status: "unavailable", reason, artifact: null, notSaved: null, upload: null, expiresAt: null, next: null, other: false };
      };
      const found = [await direct().catch(unavailable), await files().catch(unavailable)].filter(row => row !== undefined);
      if (!found.length) throw new CliError(t("No publication of your account has the key {key}. The server keeps results for seven days. A key of publish or update is only found with the same server address, account, --tenant and --share-token.", { key }), EXIT.failed, { code: "operation_not_found" });
      if (problems.length === found.length) throw problems[0];
      emit({ key, publications: found.map(({ other: _, ...row }) => row) }, () => {
        if (found.length > 1) say([t("Two publications have the key {key}.", { key })]);
        for (const { other, ...row } of found) {
          say([t("{key}: {status}", { key, status: row.status }), ...outcome(row, other).map(line => "  " + line),
            ...row.next && !row.upload?.retryable ? ["  " + t("See where it stands: {command}", { command: row.next })] : [], ...missed(row.notSaved)]);
          // Once the content is published, sending the files again is no remedy.
          if (row.upload && row.status !== "completed") show(row.upload, !row.artifact || row.upload.retryable);
        }
      });
    });

  uploads.command("handoff").description(t("Let another machine send one archive without your credentials: prints the command to run there, with a ticket that works once and for a short time"))
    .argument("[archive-name]", t("file name of the archive there: .zip, .rar, .7z, .tar, .tar.gz or .tgz"))
    .option("--update <slug>", t("the archive will replace the content of this artifact")).option("--upload <id>", t("a new ticket for an open upload that has received nothing"))
    .addHelpText("after", t("The ticket is a credential for this one upload: whoever has it can send the archive. It is only in the output of this command. A transfer that starts uses it up, whatever comes of it. If sending fails, look with uploads status before you ask for a new ticket: the archive may have arrived. A new ticket makes an earlier unused one worthless. Nothing is published until you run uploads publish here. The other machine has to reach the server at the address this command uses (--base)."))
    .action(async (name: string | undefined, { update, upload: existing }: { update?: string; upload?: string }) => {
      if ((name === undefined) === (existing === undefined)) usage("Give the file name of the archive, or --upload with the ID of an open upload");
      if (existing !== undefined && update !== undefined) usage("--update belongs to a new upload; the one in --upload keeps what it was opened for");
      if (name !== undefined && !isArchiveName(name)) usage("Give a file name without a folder that ends in .zip, .rar, .7z, .tar, .tar.gz or .tgz");
      const c = client();
      if ((await c.uploadLimits()).shellUploads !== 1) throw new CliError(t("{base} cannot take an archive from another machine: its version is too old. Nothing was opened.", { base: c.baseUrl }), EXIT.failed, { code: "not_supported" });
      let id = existing, version: string | undefined, closes = Infinity;
      if (id === undefined) {
        if (update !== undefined) version = (await c.getSite(update)).version.id;
        id = (await c.openUpload({ slug: update, package: { source: "archive", name } })).versionId;
      } else {
        const upload = await look(c, id);
        if (upload.status !== "uploading") throw new CliError(t("Upload {id} was submitted already: it is {status}. Start a new one with uploads handoff ARCHIVE_NAME.", { id, status: upload.status }), EXIT.failed, { code: "already_submitted", next: statusOf(id) });
        if (upload.files.length || upload.partialFiles?.length) throw new CliError(t("Upload {id} has received files already. Look at it with {command}, or start a new one with uploads handoff ARCHIVE_NAME.", { id, command: statusOf(id) }), EXIT.failed, { code: "not_empty", next: statusOf(id) });
        closes = upload.expiresAt ?? Infinity;
      }
      const again = repair("uploads handoff --upload=" + quote(id)).line, command = statusOf(id);
      // Nothing from this answer goes into an error, not even its text: it can contain the ticket.
      const refused = (message: string, code: string, exit: number = EXIT.failed, next?: string, reason = "") =>
        new CliError(t(message, { id: id!, again, command, reason }), exit, { code, next, denied: exit === EXIT.signIn || code === "forbidden" || code === "upload_not_found" });
      const unusable = (reason: string) => refused("There is no usable ticket for upload {id} ({reason}). Ask for a new one, which replaces it: {again}", "no_ticket", EXIT.failed, undefined, reason);
      const answered = await c.uploadTicket(id).catch(error => {
        const status = answer(error)?.status;
        if (status === 401) throw refused("There is no ticket for upload {id}: the server asks for a sign-in.", "sign_in_required", EXIT.signIn);
        if (status === 403) throw refused("There is no ticket for upload {id}: the server does not allow it to this account.", "forbidden");
        if (status === 404) throw refused("There is no ticket: your account has no open upload with the ID {id} on this server any more.", "upload_not_found");
        if (status === 409) throw refused("There is no ticket for upload {id}: something may have arrived for it already. Look first: {command}", "conflict", EXIT.changed, command);
        if (status === 429) throw refused("There is no ticket for upload {id}: too many requests. Wait a little, then ask again: {again}", "rate_limited");
        throw unusable(status === undefined ? t("no clear answer") : "HTTP " + status);
      });
      const ticket = answered.headers?.["X-Upload-Ticket"], archive = name ?? answered.archiveName, expiresAt = Math.min(Date.parse(String(answered.expiresAt)), closes);
      if (typeof ticket !== "string" || !/^[\w-]{20,128}$/.test(ticket) || typeof archive !== "string" || !isArchiveName(archive) || Number.isNaN(expiresAt)) throw unusable(t("the answer is not valid"));
      // Built here, so that nothing the server wrote is run by a shell without quotes, or goes to another server.
      const file = word(archive), address = c.ticketAddress(id);
      // Through a pipe, zip cannot keep what an archive of that name had. That archive is replaced only once packing is done.
      const packer = /\.zip$/i.test(archive) ? "zip -qr -" : /\.(tar\.gz|tgz)$/i.test(archive) ? "tar -czf -" : /\.tar$/i.test(archive) ? "tar -cf -" : null;
      const pack = packer && `(cd FOLDER && ${packer} . > "$OLDPWD"/${file}.part && mv -f "$OLDPWD"/${file}.part "$OLDPWD"/${file})`;
      const send = `curl --fail-with-body -sS -g -T ${file} -H ${word("X-Upload-Ticket: " + ticket)} ${word(address)}`;
      const publish = next("uploads publish" + (version === undefined ? "" : ` --update=${quote(update!)} --expected-version=${quote(version)}`), id);
      const publishNote = [...existing === undefined ? [] : [t("If the upload was opened for an artifact that exists, add --update SLUG --expected-version ID.")],
        ...process.env.RESLOPE_TOKEN && !c.anonymous ? [t("Run it with the same RESLOPE_TOKEN.")] : []].join(" ") || null;
      emit({ id, archiveName: archive, replaces: update ?? null, expectedVersion: version ?? null, maxBytes: answered.maxBytes ?? null, expiresAt, pack, send, publish, publishNote }, () => {
        say([t("Upload {id} waits for {archive}", { id: id!, archive }),
          ...typeof answered.maxBytes === "number" ? [t("At most {size}.", { size: mb(answered.maxBytes) })] : [],
          t("The ticket is good until {date}. Whoever has it can send the archive. A transfer that starts uses it up.", { date: when(expiresAt) }),
          ...pack ? [t("On the other machine, pack the folder. Put its path in place of FOLDER, and run this outside of it. A file {archive} that is there already is replaced:", { archive }), "  " + pack] : [],
          pack ? t("When that has worked, send the archive from there:") : t("On the other machine, send the archive:"), "  " + send,
          t("Then publish it here:"), "  " + publish, ...publishNote ? ["  " + publishNote] : [],
          t("If sending fails, look first: {command}", { command }), t("If nothing has arrived, get a new ticket: {again}", { again })]);
      });
    });

  uploads.command("publish").description(t("Publish an archive that another machine has sent, as a new artifact or as the next version of one"))
    .argument("<id>", t("upload ID, as uploads handoff prints it"))
    .option("-t, --title <title>", t("title of a new artifact (default: the name of the archive)"))
    .option("--description <text>", t("one-line description, up to 200 characters"))
    .addOption(new Option("--visibility <state>", t("who can open the main link (default: as with publish, private unless your settings or the server's say otherwise)")).choices(["private", "team", "unlisted", "public"]))
    .option("--draft", t("mark a new artifact as Draft")).option("--official", t("designate this version as the only official version"))
    .option("--update <slug>", t("the artifact whose content it replaces, as given to uploads handoff"))
    .option("--expected-version <id>", t("the version it replaces; required with --update"), value => { if (value.trim()) return value; throw new InvalidArgumentError(t("give a version ID")); })
    .addHelpText("after", t("Only for an upload that uploads handoff opened. Do not use it to finish an interrupted publish or update: files can be missing, and the server does not always notice. Repeat the same publish or update command instead."))
    .action(async (id: string, flags: { title?: string; description?: string; visibility?: AccessLevel; draft?: true; official?: true; update?: string; expectedVersion?: string }) => {
      const { title, description, visibility, draft, official, update, expectedVersion } = flags;
      if ((update === undefined) !== (expectedVersion === undefined)) usage("--update and --expected-version belong together");
      if (update !== undefined && (title !== undefined || draft)) usage("--title and --draft are for a new artifact; omit them with --update");
      if (draft && official) usage("Draft and Official cannot be set together");
      const c = client(), upload = await look(c, id);
      const refuse = (message: string, code: string) => { throw new CliError(t(message, { id, status: upload.status, command: statusOf(id) }), EXIT.failed, { code, next: statusOf(id) }); };
      if (upload.status !== "uploading") return refuse("Upload {id} was submitted already: it is {status}. See {command}", "already_submitted");
      if (!upload.files.length && !upload.partialFiles?.length) return refuse("Upload {id} has received nothing yet.", "nothing_received");
      if (!hasArchive(upload)) return refuse("Upload {id} is not one archive that arrived in full, so it may lack files. Whoever sends them has to finish: repeat the same publish or update command there.", "not_complete");
      const result = await c.completePublication({ upload_id: id, slug: update, expected_version: expectedVersion, title, description, official, draft, visibility }, progress, job => failure(id, job))
        .catch(error => {
          if (answer(error)?.message === "Upload target does not match this operation") throw new CliError(t(update === undefined
            ? "Upload {id} was opened for an artifact that exists. Name it with --update {slug} --expected-version ID." : "Upload {id} was not opened for {slug}. Nothing was published.", { id, slug: update ?? (upload.targetSlug ? quote(upload.targetSlug) : "SLUG") }), EXIT.usage, { cause: error, code: "wrong_target", denied: false });
          throw unclear(id, gone(id, error));
        });
      const artifact = artifactView(c, result), notSaved = unsaved(result), slug = result.slug;
      // The answer does not know the access that comes from a default.
      const access = await c.getVisibility(slug).then(row => row.access ?? row.visibility, () => null);
      emit({ id, artifact, access, notSaved }, () => say([
        t("Published upload {id} as {slug}, version {version}", { id, slug, version: artifact.versionId ?? "?" }), "  " + t("address: {url}", { url: artifact.url ?? "?" }),
        "  " + t("access: {access}", { access: access ?? t("unknown; see reslope access {slug}", { slug }) }), ...missed(notSaved),
      ]));
      if (notSaved.length) throw partly(artifact, notSaved);
    });
}
