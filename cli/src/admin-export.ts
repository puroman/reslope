/** `reslope admin artifacts export` and `versions`: anybody's artifact as a file here, and which versions it has, for a reason that the server records. */
import { readdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { Command } from "commander";
import { checkReason, flag, searchText, when, type AdminTools } from "./admin-shared.js";
import type { Session } from "./cli.js";
import type { ReslopeClient } from "./client.js";
import { identifier } from "./copy-transfer.js";
import { oneLine, t } from "./i18n.js";
import { answer, CliError, describe, EXIT, usage } from "./outcome.js";
import { mb } from "./publish.js";
import { ending, placeFor, writePrivate } from "./saved-files.js";

export function downloading(artifacts: Command, { make, base, io, emit, next }: Session, { asAdmin, save, say }: AdminTools) {
  interface Words { feature: string; old: string; role: string; missing: string; doubt: string }
  /** One request about anybody's artifact, which the server records before it answers. Only its administrators may send one. */
  async function recorded<T extends object>(slug: string, { feature, old, role, missing, doubt }: Words, send: (c: ReslopeClient) => Promise<T>) {
    // Asked without a token, and before the reason leaves this computer.
    if (!(await make(base(), null).features()).includes(feature)) throw new CliError(t(old, { base: base() }), EXIT.failed, { code: "not_supported" });
    return asAdmin(c => save(() => send(c), { next: next("admin log"), doubt: () => doubt + " " + t("Look before you repeat it, because each request is recorded. With the power admin: {command}", { command: next("admin log") }) }).catch(error => {
      const { status, code } = answer(error) ?? {};
      if (code === "role_required") throw new CliError(role, EXIT.failed, { cause: error, code, denied: false, next: null });
      if (status !== 404) throw error;
      const list = next(["admin artifacts list", ...flag("query", searchText(slug))].join(" "));
      throw new CliError([describe(error).message, missing, t("With the power admin you can find it, or with --state deleted a deleted one: {command}", { command: list })].join("\n"), EXIT.failed, { cause: error, code: "not_found", denied: false, next: list });
    }), "download");
  }
  const slugOf = t("slug of the artifact, in full"), why = t("why; the artifact's owner and the administrators see it");

  artifacts.command("versions").description(t("List the versions of anybody's artifact, the newest first, for a reason that the server records"))
    .argument("<slug>", slugOf, identifier).requiredOption("--reason <text>", why, checkReason)
    .addHelpText("after", t("It gives the IDs that reslope admin artifacts export takes with --version-id. It also works for a private artifact and for one that is taken down, but not for a deleted one. Each look is recorded before the server answers. The owner sees that an administrator looked, and the reason, but not who it was; administrators see that too."))
    .action(async (name: string, { reason }: { reason: string }) => {
      const slug = name.trim();
      const { versions, currentVersionId } = await recorded(slug, { feature: "admin-versions",
        old: "{base} does not let administrators list the versions of an artifact from the command line: its version is too old, or its rules do not allow it.",
        role: t("Only an administrator of the server can list the versions of somebody else's artifact."),
        missing: t("There is no such artifact, it is deleted, or its workspace is disabled."),
        doubt: t("The server may have recorded this look with your reason already."),
      }, async c => {
        const sent = await c.versionsAsAdmin(slug, reason);
        if (!Array.isArray(sent.versions)) throw new Error(t("The server sent an empty or incomplete answer."));
        return sent;
      });
      const effects = [t("The server recorded this look with your reason. The artifact's owner sees both, but not who it was. Administrators see that too.")];
      emit({ slug, currentVersionId, versions, recorded: true, effects }, () => {
        for (const { id, createdAt, source } of versions) io.out([id, when(createdAt), source ?? "", id === currentVersionId ? "current" : ""].map(oneLine).join("\t").trimEnd());
        say([t("Download one: {command}", { command: next("admin artifacts export --version-id=VERSION_ID --reason=REASON", slug) }), ...effects]);
      });
    });

  artifacts.command("export").description(t("Download anybody's artifact into a new file, for a reason that the server records"))
    .argument("<slug>", slugOf, identifier).requiredOption("--reason <text>", why, checkReason)
    .option("--version-id <id>", t("download this version, by its ID from reslope admin artifacts versions (default: the current one)"), identifier)
    .option("-o, --out <file>", t("a new file that only you can read (default: the slug, with the ending of the uploaded archive or .zip)"))
    .addHelpText("after", t("You get the archive as it was uploaded, or else a ZIP of the files, without comments and shared data. It also works for a private artifact and for one that is taken down, but not for a deleted one. Each download is recorded before it starts, so the command never repeats one by itself. The owner sees the download and the reason, but not who it was; administrators see that too."))
    .action(async (name: string, { reason, versionId: asked, out }: { reason: string; versionId?: string; out?: string }) => {
      const slug = name.trim(), own = encodeURIComponent(slug);
      if (out !== undefined && (!out.trim() || out === "-")) usage("The download goes only into a new file, never to the output. Name one with --out FILE");
      // The ending comes only with the download, so whatever has the name with any ending counts as in the way.
      const there = out ?? (await readdir(".")).find(file => ending(file) && file.toLowerCase() === (own + ending(file)).toLowerCase()) ?? own + ".zip", place = await placeFor(there);
      const { bytes, versionId, name: originalName = null } = await recorded(slug, { feature: "admin-download",
        old: "{base} does not let administrators download artifacts from the command line: its version is too old, or its rules do not allow it.",
        role: t("Only an administrator of the server can download somebody else's artifact."),
        missing: asked === undefined ? t("There is no such artifact, it is deleted, or its workspace is disabled.")
          : [t("There is no such artifact or version, the artifact is deleted, or its workspace is disabled."), t("The server may have recorded this with your reason already."), t("See its versions: {command}", { command: next("admin artifacts versions --reason=REASON", slug) })].join("\n"),
        doubt: t("No file was saved, but the server may have recorded the download with your reason already."),
      }, async c => {
        const sent = await c.downloadAsAdmin(slug, reason, asked);
        // Such as the page of a gateway.
        if (!sent.versionId || !sent.bytes.length || /^(text\/|application\/json)/i.test(sent.type ?? "")) throw new Error(t("The server did not send an archive."));
        if (asked !== undefined && sent.versionId !== asked) throw new Error(t("The server sent another version: {id}", { id: sent.versionId }));
        return sent;
      });
      const file = out ?? own + (ending(originalName ?? "") || ".zip");
      try { await writePrivate(join(dirname(place), basename(file)), bytes); }
      catch (error) { throw new CliError(t("{message}\nNo file was saved, but the server has recorded the download with your reason.", { message: (error as Error).message }), EXIT.failed, { cause: error }); }
      const effects = [t("The server recorded the download with your reason. The artifact's owner sees both, but not who it was. Administrators see that too.")];
      emit({ slug, versionId, file, bytes: bytes.length, originalName, recorded: true, effects }, () => say([t("{file} ({size}), version {id}", { file, size: mb(bytes.length), id: versionId! }), ...effects]));
    });
}
