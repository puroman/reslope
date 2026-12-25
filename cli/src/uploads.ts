/** `reslope uploads`: what was sent and not yet published, or failed; another try; giving up; and sending from another machine. */
import { InvalidArgumentError, Option } from "commander";
import { quote } from "./arguments.js";
import type { Session } from "./cli.js";
import { ApiError, type AccessLevel, type OpenUpload, type PackageJob, type ReslopeClient, type VersionResult } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { answer, CliError, EXIT, usage } from "./outcome.js";
import { mb } from "./publish.js";
import { publicationId } from "./recovery.js";

const LISTED = "The list has the last 50 folders and archives that were submitted, until they expire. An upload that is still open is not in it: use reslope uploads status ID.";
const ARCHIVE = /\.(zip|rar|7z|tar|tar\.gz|tgz)$/i;
const isArchiveName = (name: string) => ARCHIVE.test(name) && name.length <= 255 && !/[\\/\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(name);
const when = (ms: number | null) => ms === null ? "?" : new Date(ms).toISOString();
/** Always in quotes, for a shell on another machine. */
const word = (text: string) => "'" + text.replaceAll("'", "'\\''") + "'";

const artifactView = (c: ReslopeClient, { slug, title, kind, versionId, url }: Partial<VersionResult>) =>
  ({ slug: slug ?? null, title: title ?? null, kind: kind ?? null, versionId: versionId ?? null, url: url ? c.absolute(url) : null });
/** What the publication should have set besides the content. */
function unsaved(result: Partial<VersionResult> & { tagsError?: string; previewError?: string } = {}) {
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
    title: job?.title ?? null, replaces: job?.targetSlug ?? null,
    receivedFiles: open ? open.files.length + parts.filter(part => part.sealed).length : null,
    receivedBytes: open ? bytes(open.files) + bytes(parts.flatMap(part => part.chunks)) : null,
    unfinishedFiles: open ? parts.filter(part => !part.sealed).length : null,
    artifact: job?.result ? artifactView(c, job.result) : null, notSaved: unsaved(job?.result), expiresAt: upload.expiresAt ?? null,
  };
}
type UploadView = ReturnType<typeof uploadView>;
/** One archive, received in full. Only whoever sends single files knows whether they are all there. */
const hasArchive = ({ files, partialFiles = [] }: OpenUpload) => files.length ? files.length === 1 && files[0].relpath === "original"
  : partialFiles.length === 1 && partialFiles[0].path === "original" && !!partialFiles[0].sealed;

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
  function show(view: UploadView, archive = false) {
    const { id, status, reason, title, replaces, artifact, notSaved, expiresAt, receivedFiles, receivedBytes, unfinishedFiles, attempts } = view;
    say([
      t("Upload {id}: {status}", { id, status }),
      ...title === null ? [] : ["  " + t("title: {title}", { title })],
      ...replaces === null ? [] : ["  " + t("replaces the content of: {slug}", { slug: replaces })],
      ...status === "queued" || status === "processing" ? ["  " + t("progress: {progress}", { progress: advance(view) })] : [],
      ...attempts !== null && attempts > 1 ? ["  " + t("attempts: {n}", { n: attempts })] : [],
      ...receivedFiles === null ? [] : ["  " + t("received: {bytes} bytes; {files} files are complete", { files: receivedFiles, bytes: receivedBytes ?? 0 })],
      ...unfinishedFiles ? ["  " + t("not received in full: {n} files", { n: unfinishedFiles })] : [],
      ...reason === null ? [] : ["  " + t("reason: {reason}", { reason })],
      ...status === "failed" ? ["  " + remedy(id, view.retryable).text] : [],
      ...artifact ? ["  " + t("artifact: {url} ({slug}, version {version})", { url: artifact.url ?? "?", slug: artifact.slug ?? "?", version: artifact.versionId ?? "?" })] : [],
      ...notSaved.map(line => "  " + t("not saved with it: {line}", { line })),
      ...archive ? ["  " + t("Publish it: {command}", { command: repair("uploads publish", id).line })] : [],
      ...expiresAt === null ? [] : ["  " + t("expires: {date}", { date: when(expiresAt) })],
    ]);
  }
  /** Shows an upload. With `strict`, the exit code says how it ended. */
  function report(c: ReslopeClient, id: string, upload: PackageJob | OpenUpload, strict: boolean) {
    const view = uploadView(c, id, upload), archive = upload.status === "uploading" && hasArchive(upload);
    emit(view, () => show(view, archive));
    if (!strict) return;
    if (upload.status === "uploading") throw new CliError(t("Upload {id} was not submitted, so there is nothing to wait for.", { id }), EXIT.failed, { code: "not_submitted" });
    if (upload.status === "failed") throw failure(id, upload, true);
    if (view.notSaved.length) throw new CliError(t("The content was published, but not everything that came with it was saved ({list}). Set it with reslope access, reslope set or reslope preview.", { list: view.notSaved.join(", ") }), EXIT.partly, { told: true });
  }
  const settled = (c: ReslopeClient, id: string) => c.settledPackage(id, progress).catch(error => { throw unclear(id, gone(id, error), " --wait"); });

  uploads.command("list").description(t("List the folders and archives you submitted lately, with their state and why one failed"))
    .addHelpText("after", t(LISTED))
    .action(async () => {
      const c = client(), { jobs } = await c.uploadJobs(), rows = jobs.map(job => uploadView(c, job.versionId, job));
      emit({ uploads: rows, note: t(LISTED) }, () => {
        if (!rows.length) say([t("No uploads."), t(LISTED)]);
        for (const row of rows) io.out([row.id, row.status, row.title ?? "", row.status === "failed" ? (row.retryable ? t("can be retried: {reason}", { reason: row.reason ?? "" }) : row.reason ?? "")
          : row.artifact?.url ?? advance(row), t("expires {date}", { date: when(row.expiresAt) })].map(oneLine).join("\t"));
      });
    });

  uploads.command("status").description(t("Show one upload: open, waiting, processed, failed or published, and until when the server keeps it"))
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
      const confirm = confirmation(yes ?? dryRun), c = client();
      if (!(await c.features()).includes("upload-cancel"))
        throw new CliError(t("{base} cannot cancel an upload from the command line: its version is too old. Nothing was cancelled. The upload expires by itself.", { base: c.baseUrl }), EXIT.failed, { code: "not_supported" });
      const upload = await look(c, id), view = uploadView(c, id, upload);
      if (upload.status === "completed") throw new CliError(t("Upload {id} is published as {slug}, so there is nothing to cancel.", { id, slug: view.artifact?.slug ?? "?" }), EXIT.failed, { code: "already_published" });
      if (upload.status === "queued" || upload.status === "processing") {
        const command = statusOf(id, " --wait");
        throw new CliError(t("Upload {id} cannot be cancelled: the server is working on it. See how it ends with {command}", { id, command }), EXIT.failed, { code: "in_progress", next: command });
      }
      const effects = [
        ...upload.status === "failed" ? [t("The files that were sent are deleted for good, so it cannot be tried again."),
          t("If reslope publish or update sent them, give it a new --operation-key to send the same files again.")]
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

  uploads.command("operation").description(t("Look up a publication by its operation key: running, to be repeated, or done with its result"))
    .argument("<key>", t("the --operation-key of publish or update, or an Idempotency-Key of the API"))
    .addHelpText("after", t("The server keeps a result for seven days. For a key of publish or update, use the same server address, account, --tenant and --share-token. Keys of reslope data set are not covered."))
    .action(async (key: string) => {
      const c = client(), unavailable = t("The publication with the key {key} was saved, and that artifact is no longer there.", { key });
      const find = (name: string) => c.operationStatus(name).catch(error => {
        const code = error instanceof ApiError ? error.code : undefined;
        if (code === "operation_not_found") return;
        throw code === "site_not_found" ? new CliError(unavailable, EXIT.failed, { code: "artifact_gone", denied: false }) : error;
      });
      let found = await find(key), sent: string | undefined;
      // What a person gives to publish names several steps on the server: see transfer() in publish.ts.
      if (!found) {
        const id = await publicationId(c, key), inline = await find(id + ":inline");
        found = inline;
        for (let round = 0; inline?.status !== "completed" && found?.status !== "completed" && round < 100; round++) {
          const start = await find(`${id}:start:${round}`);
          if (!start) break;
          sent = start.result?.versionId;
          found = await find(`${id}:commit:${round}`) ?? { status: start.status === "running" ? "running" : "retryable", expiresAt: start.expiresAt };
        }
      }
      if (!found) throw new CliError(t("No publication of your account has the key {key}. The server keeps results for seven days. A key of publish or update is only found with the same server address, account, --tenant and --share-token.", { key }), EXIT.failed, { code: "operation_not_found" });
      const { status, result, expiresAt } = found;
      // An API client can also give a key to the opening of an upload. Its result has nothing but the ID.
      const opened = result && result.slug === undefined && !("edits" in result);
      if (opened) sent = result.versionId;
      const upload = sent === undefined ? null : await c.packageStatus(sent).then(row => uploadView(c, sent!, row), error => {
        if (answer(error)?.status === 404) return null;
        throw error;
      });
      const artifact = result && !opened ? artifactView(c, result) : null;
      emit({ key, status, artifact, notSaved: unsaved(result), upload, expiresAt: expiresAt ?? null }, () => {
        say([t("{key}: {status}", { key, status }), "  " + (status === "completed" ? opened ? t("It opened upload {id} and published nothing.", { id: sent! })
          : t("Published: {url} (version {version})", { url: artifact?.url ?? "?", version: artifact?.versionId ?? "?" })
          : status === "running" ? upload?.status === "failed" ? t("The server still reserves the key, but the upload failed.") : t("The server is working on it, or the processing of its files failed. reslope uploads list shows which.")
          : t("Nothing is published with this key yet. Repeat the same command with the same files, options and key.")),
        ...unsaved(result).map(line => "  " + t("not saved with it: {line}", { line }))]);
        if (upload && status !== "completed") show(upload);
      });
    });

  uploads.command("handoff").description(t("Let another machine send one archive without your credentials: prints the command to run there, with a ticket that works once and for a short time"))
    .argument("[archive-name]", t("file name of the archive there: .zip, .rar, .7z, .tar, .tar.gz or .tgz"))
    .option("--update <slug>", t("the archive will replace the content of this artifact")).option("--upload <id>", t("a new ticket for an open upload that has received nothing"))
    .addHelpText("after", t("The ticket is a credential for this one upload: whoever has it can send the archive. It is only in the output of this command. A transfer that fails uses it up. A new ticket makes an earlier unused one worthless. Nothing is published until you run uploads publish here. The other machine has to reach the server at the address this command uses (--base)."))
    .action(async (name: string | undefined, { update, upload: existing }: { update?: string; upload?: string }) => {
      if ((name === undefined) === (existing === undefined)) usage("Give the file name of the archive, or --upload with the ID of an open upload");
      if (existing !== undefined && update !== undefined) usage("--update belongs to a new upload; the one in --upload keeps what it was opened for");
      if (name !== undefined && !isArchiveName(name)) usage("Give a file name without a folder that ends in .zip, .rar, .7z, .tar, .tar.gz or .tgz");
      const c = client();
      if ((await c.uploadLimits()).shellUploads !== 1) throw new CliError(t("{base} cannot take an archive from another machine: its version is too old. Nothing was opened.", { base: c.baseUrl }), EXIT.failed, { code: "not_supported" });
      let id = existing, version: string | undefined;
      if (id === undefined) {
        if (update !== undefined) version = (await c.getSite(update)).version.id;
        id = (await c.openUpload({ slug: update, package: { source: "archive", name } })).versionId;
      } else {
        const upload = await look(c, id);
        if (upload.status !== "uploading") throw new CliError(t("Upload {id} was submitted already: it is {status}. Start a new one with uploads handoff ARCHIVE_NAME.", { id, status: upload.status }), EXIT.failed, { code: "already_submitted", next: statusOf(id) });
        if (upload.files.length || upload.partialFiles?.length) throw new CliError(t("Upload {id} has received files already. Look at it with {command}, or start a new one with uploads handoff ARCHIVE_NAME.", { id, command: statusOf(id) }), EXIT.failed, { code: "not_empty", next: statusOf(id) });
      }
      const again = repair("uploads handoff --upload=" + quote(id)).line;
      // Text from this answer never goes into an error: it can contain the ticket.
      const unusable = (reason: string) => new CliError(t("There is no usable ticket for upload {id} ({reason}). Ask for a new one, which replaces it: {again}", { id: id!, reason, again }), EXIT.failed, { code: "no_ticket" });
      const answered = await c.uploadTicket(id).catch(error => {
        const status = answer(error)?.status;
        if (status === undefined || status >= 500 || status === 408) throw unusable(status === undefined ? t("no clear answer") : "HTTP " + status);
        throw gone(id!, error);
      });
      const ticket = answered.headers?.["X-Upload-Ticket"], archive = name ?? answered.archiveName, expiresAt = Date.parse(String(answered.expiresAt));
      if (typeof ticket !== "string" || !/^[\w-]{20,128}$/.test(ticket) || typeof archive !== "string" || !isArchiveName(archive) || Number.isNaN(expiresAt)) throw unusable(t("the answer is not valid"));
      // Built here, so that nothing the server wrote is run by a shell without quotes, or goes to another server.
      const file = word(archive), address = c.ticketAddress(id);
      const pack = /\.zip$/i.test(archive) ? `(cd FOLDER && zip -qr "$OLDPWD"/${file} .)` : /\.(tar\.gz|tgz)$/i.test(archive) ? `tar -czf ${file} -C FOLDER .` : /\.tar$/i.test(archive) ? `tar -cf ${file} -C FOLDER .` : null;
      const send = `curl --fail-with-body -sS -g -T ${file} -H ${word("X-Upload-Ticket: " + ticket)} ${word(address)}`;
      const publish = repair("uploads publish" + (version === undefined ? "" : ` --update=${quote(update!)} --expected-version=${quote(version)}`), id).line;
      emit({ id, archiveName: archive, replaces: update ?? null, expectedVersion: version ?? null, maxBytes: answered.maxBytes ?? null, expiresAt, pack, send, publish }, () => {
        say([t("Upload {id} waits for {archive}", { id: id!, archive }),
          ...typeof answered.maxBytes === "number" ? [t("At most {size}. The ticket works once, until {date}. Whoever has it can send the archive.", { size: mb(answered.maxBytes), date: when(expiresAt) })] : [t("The ticket works once, until {date}. Whoever has it can send the archive.", { date: when(expiresAt) })],
          ...pack ? [t("On the other machine, pack the folder (put its path in place of FOLDER):"), "  " + pack] : [],
          t("On the other machine, send the archive:"), "  " + send, t("Then publish it here:"), "  " + publish,
          ...existing !== undefined ? [t("If it was opened for an artifact that exists, add --update SLUG --expected-version ID.")] : [],
          t("If sending fails, the ticket is used up. Get a new one: {again}", { again })]);
      });
    });

  uploads.command("publish").description(t("Publish an archive that another machine has sent, as a new artifact or as the next version of one"))
    .argument("<id>", uploadId)
    .option("-t, --title <title>", t("title of a new artifact (default: the name of the archive)"))
    .option("--description <text>", t("one-line description, up to 200 characters"))
    .addOption(new Option("--visibility <state>", t("who can open the main link (default: as with publish, private unless your settings or the server's say otherwise)")).choices(["private", "team", "unlisted", "public"]))
    .option("--draft", t("mark a new artifact as Draft")).option("--official", t("designate this version as the only official version"))
    .option("--update <slug>", t("the artifact whose content it replaces, as given to uploads handoff"))
    .option("--expected-version <id>", t("the version it replaces; required with --update"), value => { if (value.trim()) return value; throw new InvalidArgumentError(t("give a version ID")); })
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
            ? "Upload {id} was opened for an artifact that exists. Name it with --update SLUG --expected-version ID." : "Upload {id} was not opened for {slug}. Nothing was published.", { id, slug: update ?? "" }), EXIT.usage, { cause: error, code: "wrong_target", denied: false });
          throw unclear(id, gone(id, error));
        });
      const artifact = artifactView(c, result), notSaved = unsaved(result), slug = result.slug;
      // The answer does not know the access that comes from a default.
      const access = await c.getVisibility(slug).then(row => row.access ?? row.visibility, () => null);
      emit({ id, artifact, access, notSaved }, () => say([
        t("Published upload {id} as {slug}, version {version}", { id, slug, version: artifact.versionId ?? "?" }), "  " + t("address: {url}", { url: artifact.url ?? "?" }),
        "  " + t("access: {access}", { access: access ?? t("unknown; see reslope access {slug}", { slug }) }), ...notSaved.map(line => "  " + t("not saved with it: {line}", { line })),
      ]));
      if (!notSaved.length) return;
      const repairs = [...result.visibilityError && visibility ? [repair("access", slug, visibility)] : [], ...result.descriptionError && description !== undefined ? [repair("set --description=" + quote(description), slug)] : []];
      throw new CliError(t("The content was published, but not everything that came with it was saved ({list}). Do not publish it again. {commands}", { list: notSaved.join(", "), commands: repairs.length ? t("Set it with: {lines}", { lines: repairs.map(row => row.line).join("; ") }) : "" }).trim(),
        EXIT.partly, { next: repairs.length === 1 ? repairs[0].next : undefined });
    });
}
