/** `reslope versions diff` and `versions wait`, and who made a version. */
import { isUtf8 } from "node:buffer";
import { unzipSync } from "fflate";
import { InvalidArgumentError } from "commander";
import { quote, range } from "./arguments.js";
import type { Session } from "./cli.js";
import { ApiError, type ReslopeClient, type VersionRow } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { changedLines } from "./line-diff.js";
import { changesIn, digests, unzip, type ZipEntries } from "./link.js";
import { answer, CliError, EXIT } from "./outcome.js";
import { mb } from "./publish.js";

/** Refuses what would lead to another address of the server, or what the client would leave out of it. */
export const identifier = (value: string) => {
  if (!/^\.*$/.test(value.trim())) return value;
  throw new InvalidArgumentError(t("the identifier is empty or only dots"));
};

/** The name as the server gives it. It gives none to a visitor, through a share link, or for an account without one. */
export const withAuthor = ({ actor, ...row }: VersionRow) => ({ ...row, author: actor?.name ?? null });
export const authorText = (author: string | null) => author === null ? t("unknown") : oneLine(author);

/** Lines shown in one comparison, characters of one line, and the size up to which a file is compared by line. */
const MOST_LINES = 500, LINE = 500, TEXT_BYTES = 1024 * 1024;

/** The files of a version. Refuses what is larger than an upload may be, before anything is unpacked. */
async function files(c: ReslopeClient, slug: string, versionId?: string) {
  const { maxBytes, maxFileBytes, maxFiles } = await c.uploadLimits(), found = await c.export(slug, versionId);
  let count = 0, bytes = 0, largest = 0;
  unzipSync(found.zip, { filter: ({ originalSize }) => { count++; bytes += originalSize; largest = Math.max(largest, originalSize); return false; } });
  if (bytes > maxBytes || largest > maxFileBytes || count > 2 * maxFiles) throw new CliError(t("Version {id} is too large to compare: it exceeds the upload limits of this server", { id: found.versionId ?? versionId ?? "" }));
  if (!found.versionId) throw new CliError("The server did not report the exported version");
  return { id: found.versionId, entries: unzip(found.zip) };
}

const text = (bytes: Uint8Array) => bytes.length <= TEXT_BYTES && isUtf8(bytes) && !bytes.includes(0) ? Buffer.from(bytes).toString("utf8") : undefined;

function compare(before: ZipEntries, after: ZipEntries, stat?: boolean) {
  const now = new Map(Object.entries(digests(after)).map(([path, sha256]) => [path, { sha256 }]));
  const { added, removed, changed } = changesIn(now, digests(before));
  let room = MOST_LINES;
  const sizes = (paths: string[], entries: ZipEntries) => paths.sort().map(path => ({ path, bytes: entries.get(path)!.length }));
  return {
    added: sizes(added, after), removed: sizes(removed, before),
    changed: changed.sort().map(path => {
      const old = before.get(path)!, fresh = after.get(path)!, was = stat ? undefined : text(old), is = stat ? undefined : text(fresh);
      const row = { path, bytesBefore: old.length, bytes: fresh.length };
      if (was === undefined || is === undefined) return row;
      const all = changedLines(was, is), lines = all.slice(0, room).map(line => line.length > LINE ? line.slice(0, LINE) + "…" : line);
      room -= lines.length;
      return { ...row, lines, linesLeftOut: all.length - lines.length };
    }),
  };
}

const GAP_MS = 5_000, LOOK_MS = 15_000, STREAM_MS = 60_000;
/** Whether waiting longer cannot help, because the server gave a clear answer. */
const final = (error: unknown) => error instanceof ApiError && error.status < 500 && ![408, 429].includes(error.status);

/** The server's events only say when to look. Looks are at least 5 seconds apart, and one follows each break of the connection. */
async function change(c: ReslopeClient, slug: string, { after, data, seconds }: { after?: string; data?: boolean; seconds: number }) {
  const end = Date.now() + 1000 * seconds, { versions, currentVersionId } = await c.listVersions(slug);
  if (!currentVersionId) throw new CliError("The current version cannot be seen here, so there is nothing to wait for. A link to a fixed version never changes.");
  if (after !== undefined && !versions.some(row => row.id === after)) throw new CliError(t("{slug} has no version {id}", { slug, id: after }), EXIT.failed, { code: "not_found" });
  const shown = after ?? currentVersionId;
  if (shown !== currentVersionId) return { changed: "version", versionId: currentVersionId, after: shown };
  const seen = data ? (await c.dataFreshness(slug).catch(error => {
    throw answer(error)?.code === "capability_disabled" ? new CliError(t("{slug} has no shared data to wait for. Leave out --data", { slug }), EXIT.failed, { code: "no_shared_data" }) : error;
  })).updatedAt : undefined;
  for (;;) {
    const next = Date.now() + GAP_MS;
    await c.announced(slug, shown, data ? ["version", "data"] : ["version"], AbortSignal.timeout(Math.max(1, Math.min(STREAM_MS, end - Date.now())))).catch(() => {});
    const rest = Math.min(next, end) - Date.now();
    if (rest > 0) await c.pause(rest);
    const last = Date.now() >= end, signal = AbortSignal.timeout(LOOK_MS);
    let lost: unknown;
    try {
      const { currentVersionId: versionId } = await c.listVersions(slug, { signal });
      if (versionId && versionId !== shown) return { changed: "version", versionId, after: shown };
      if (data && (await c.dataFreshness(slug, signal)).updatedAt !== seen) return { changed: "data", versionId: shown, after: shown };
    } catch (error) {
      if (final(error)) throw error;
      lost = error;
    }
    if (last) return { changed: undefined, versionId: shown, after: shown, lost };
  }
}

export function comparing(session: Session) {
  const { program, client, emit, io, out, next } = session, versions = program.commands.find(command => command.name() === "versions")!;
  versions.addHelpText("after", "\n" + t("For an artifact that is itself named like one of these commands, write the command first: reslope versions list diff"));
  versions.command("diff").description(t("Compare two versions: files added, removed and changed, and the changed lines of text files"))
    .argument("<slug>", undefined, identifier).argument("[from]", t("version ID (default: the one before the current)"), identifier).argument("[to]", t("version ID (default: the current one)"), identifier)
    .option("--stat", t("only list the files"))
    .addHelpText("after", t("Exit codes: 0 no difference, 6 differences. Nothing is written to disk. Of binary files and those over 1 MB only the sizes are shown. After {lines} lines the rest is counted, and a line is cut after {chars} characters.", { lines: MOST_LINES, chars: LINE }))
    .action(async (slug: string, from: string | undefined, to: string | undefined, { stat }: { stat?: true }) => {
      const c = client(false);
      if (from === undefined) {
        const { versions, currentVersionId } = await c.listVersions(slug);
        to = currentVersionId;
        from = versions[versions.findIndex(row => row.id === to) + 1]?.id;
        if (!to || !from) throw new CliError(t("{slug} has no earlier version to compare with", { slug }), EXIT.failed, { code: "no_earlier_version" });
      }
      const [before, after] = await Promise.all([files(c, slug, from), files(c, slug, to)]), found = compare(before.entries, after.entries, stat), { added, removed, changed } = found;
      const same = !added.length && !removed.length && !changed.length;
      emit({ slug, from: before.id, to: after.id, same, ...found }, () => {
        const say = (line: string) => io.out(oneLine(line));
        say(t(same ? "No difference between {from} and {to}" : "From {from} to {to}:", { from: before.id, to: after.id }));
        for (const { path, bytes } of added) say(t("  added    {path} ({size})", { path, size: mb(bytes) }));
        for (const { path, bytes } of removed) say(t("  removed  {path} ({size})", { path, size: mb(bytes) }));
        for (const { path, bytesBefore, bytes } of changed) say(t("  changed  {path} ({before} -> {after})", { path, before: mb(bytesBefore), after: mb(bytes) }));
        for (const row of changed) if ("lines" in row) {
          io.out("");
          say(row.path);
          row.lines.forEach(say);
          if (row.linesLeftOut) say(t("({n} more lines left out)", { n: row.linesLeftOut }));
        }
      });
      if (!same) throw new CliError("", EXIT.differences);
    });

  versions.command("wait").description(t("Wait until there is a new version, and print its ID")).argument("<slug>", undefined, identifier)
    .option("--after <version>", t("the version you know (default: the current one); if there is a newer one already, it ends at once"), identifier)
    .option("--data", t("end also when the shared data that you can read changes"))
    .option("--timeout <seconds>", t("give up after this time (1-86400, default 600)"), range(86_400, "timeout must be an integer from 1 to 86400"))
    .addHelpText("after", t("Exit codes: 0 there is something new, 1 with the code timeout when the time is up."))
    .action(async (slug: string, { after, data, timeout: seconds = 600 }: { after?: string; data?: true; timeout?: number }) => {
      const { lost, ...found } = { lost: undefined, ...await change(client(false), slug, { after, data, seconds }) };
      if (!found.changed) throw new CliError([t(data ? "Nothing new in {slug} within {n} seconds." : "No new version of {slug} within {n} seconds.", { slug, n: seconds }),
        ...lost ? [t("The last look failed, so there may be one: {message}", { message: (lost as Error).message })] : []].join(" "),
        EXIT.failed, { code: "timeout", next: next(`versions wait --after=${quote(found.after)}${data ? " --data" : ""}`, slug) });
      emit({ slug, ...found }, () => out(found.changed === "data" ? "The shared data changed." : oneLine(found.versionId)));
    });
}
