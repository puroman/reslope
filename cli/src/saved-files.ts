/** `reslope export --original`, `preview --save` and `reslope open`: an artifact as a file here, or in the browser. */
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, lstat, open, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { reads } from "./arguments.js";
import type { Session } from "./cli.js";
import type { ReslopeClient } from "./client.js";
import { identifier } from "./copy-transfer.js";
import { oneLine, t } from "./i18n.js";
import { unzip } from "./link.js";
import { answer, CliError, EXIT, usage } from "./outcome.js";
import { mb } from "./publish.js";

/** Replaces the file like `export`, but only once all of it is written. */
export async function save(file: string, bytes: Uint8Array) {
  const target = await realpath(file).catch(() => file), old = await stat(target).catch(() => undefined);
  // A device such as /dev/stdout. A folder fails with its own message.
  if (old && !old.isFile()) return writeFile(target, bytes);
  const part = `${target}.${randomUUID()}.part`;
  try {
    await writeFile(part, bytes, { flag: "wx", mode: old?.mode });
    await rename(part, target);
  } catch (error) {
    await rm(part, { force: true });
    throw error;
  }
}

const taken = (file: string, exit: number) => new CliError(t("{file} exists already. Name a new file.", { file }), exit);
/** Before anything is asked for that would have no place. Gives the real one: a link in the path can change meanwhile. */
export async function placeFor(file: string) {
  if (/[\\/]$/.test(file)) usage(t("{file} names a folder. Give the name of a new file.", { file }));
  if (await lstat(file).catch(() => null)) throw taken(file, EXIT.usage);
  try {
    const folder = await realpath(dirname(file));
    await access(folder + "/.", constants.W_OK | constants.X_OK);
    return join(folder, basename(file));
  } catch { return usage(t("The folder of {file} is not there, or you cannot write to it", { file })); }
}
/** Straight into a new file that only this person can read, so that the contents are never in a second one. */
export async function writePrivate(file: string, contents: string | Uint8Array) {
  const handle = await open(file, "wx", 0o600).catch((error: NodeJS.ErrnoException) => { throw error.code === "EEXIST" ? taken(file, EXIT.failed) : error; });
  try { await handle.writeFile(contents).finally(() => handle.close()); }
  catch (error) { await rm(file, { force: true }); throw error; }
}

/** The ending of a name from the server, which can neither choose a folder nor replace another file here. */
export const ending = (name: string) => /(\.tar)?\.[a-z0-9]{1,10}$/i.exec(name)?.[0] ?? "";

/** Reads what a visitor may read too. Whoever is not signed in and gets nothing learns that signing in may help. */
export async function readable<T>(c: ReslopeClient, work: () => Promise<T>) {
  try { return await work(); }
  catch (error) {
    if (c.authenticated || c.anonymous || ![401, 403, 404].includes(answer(error)?.status ?? 0)) throw error;
    throw new CliError(t("{message}. Without a sign-in only public artifacts can be downloaded: run `reslope login` (or set RESLOPE_TOKEN).", { message: (error as Error).message }), EXIT.signIn, { cause: error, code: "sign_in_required" });
  }
}

/** The uploaded archive as the server kept it, or the page or document itself. A folder was never one file. */
async function originalOf(c: ReslopeClient, slug: string, asked?: string) {
  const { bytes, versionId, name } = await c.download(slug, asked);
  if (!versionId || asked !== undefined && versionId !== asked) throw new CliError("The server did not report the exported version");
  // Without an archive, the server packs the files under this name.
  if (name !== undefined && name !== `${slug}-${versionId}.zip`) return { name, bytes, versionId };
  const { kind } = await c.getSite(slug, versionId), files = kind === "folder" ? [] : [...unzip(bytes)].filter(([path]) => kind === "single" || path.startsWith("original/"));
  if (files.length !== 1) throw new CliError(t("Version {id} was not uploaded as one file, or was edited since. Leave out --original to get its files as a ZIP.", { id: versionId }), EXIT.failed, { code: "no_original" });
  const [[path, original]] = files;
  return { name: path.slice(path.lastIndexOf("/") + 1), bytes: original, versionId };
}

export async function saveOriginal({ client, emit, out }: Session, slug: string, { out: file, versionId: asked }: { out?: string; versionId?: string }) {
  const c = client(false), { name, bytes, versionId } = await readable(c, () => originalOf(c, slug, asked));
  const target = file ?? encodeURIComponent(slug) + ending(name);
  await save(target, bytes);
  emit({ slug, versionId, file: target, bytes: bytes.length, originalName: name }, r => out(`${target} (${mb(r.bytes)}), version ${versionId}`));
}

/** The picture in the library, or the one that chats show for the main link, or for the share link of this call. */
export async function savePicture({ client, emit, out, context }: Session, slug: string, file: string, link: boolean) {
  const c = client(false);
  // Says first whether the artifact is there: both addresses answer the same without a picture.
  await c.siteTitle(slug);
  const picture = await c.picture(slug, link ? context().shareToken ?? null : undefined).catch(error => { if (answer(error)?.status !== 404) throw error; });
  if (!picture?.bytes.length || !/^image\/[\w.+-]+$/.test(picture.type)) throw new CliError(link
    ? "Chats show no picture for this link. They do only if anybody can open the link, and once the server has made the picture."
    : "There is no picture of this artifact yet. The server makes it after publishing, if it is set up for that.", EXIT.failed, { code: "no_picture" });
  await save(file, picture.bytes);
  emit({ slug, file, type: picture.type, bytes: picture.bytes.length, for: link ? "link" : "library" }, r => out(`${file} (${r.type}, ${mb(r.bytes)})`));
}

export function opening({ program, client, emit, io, err, context }: Session) {
  reads(program.command("open")).description(t("Open an artifact in the browser, and print its address")).argument("<slug>", undefined, identifier)
    .option("--version-id <id>", t("open this version"), identifier).option("--print", t("only print the address"))
    .addHelpText("after", t("The browser uses its own sign-in. The address never contains a token."))
    .action(async (slug: string, { versionId, print }: { versionId?: string; print?: true }) => {
      const c = client(false);
      await c.siteTitle(slug, versionId);
      const url = c.absolute("/s/" + encodeURIComponent(slug)) + (versionId === undefined ? "" : "?version=" + encodeURIComponent(versionId));
      const opened = !print && !!io.openUrl && await io.openUrl(url).then(() => true, () => false);
      emit({ slug, versionId, url, opened }, () => io.out(oneLine(url)));
      if (context().shareToken) err("The address leaves out the share token, so it opens only what the browser may open without it.");
    });

  reads(program.command("preview-url")).description(t("Get a temporary address that opens one version without signing in, for a web view or a screenshot")).argument("<slug>", undefined, identifier)
    .option("--version-id <id>", t("open this version"), identifier).option("--binding <id>", t("renew the address that came with this binding"))
    .addHelpText("after", t("The address is a secret: whoever has it can open that version until it ends, after at most 30 minutes. To share an artifact, use its normal address."))
    .action(async (slug: string, { versionId, binding }: { versionId?: string; binding?: string }) => {
      emit(await client(false).previewAddress(slug, { v: versionId, binding }), ({ url, expiresAt }) => {
        io.out(oneLine(url));
        err(t("Keep this address secret. It ends at {date}.", { date: new Date(expiresAt).toISOString() }));
      });
    });
}
