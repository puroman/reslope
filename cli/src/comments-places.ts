/** Comments on an exact place, with pictures and mentions; `reslope comments image` and `comments result`. */
import { constants, type FileHandle, open } from "node:fs/promises";
import { basename } from "node:path";
import { type Command, InvalidArgumentError } from "commander";
import { store } from "./admin-file.js";
import { when } from "./admin-shared.js";
import { range, reads } from "./arguments.js";
import type { Session } from "./cli.js";
import type { CommentScope, CommentThread, Picture, ReslopeClient, SiteText } from "./client.js";
import { commentTools, refuse } from "./comments-write.js";
import { oneLine, t } from "./i18n.js";
import { tools } from "./library.js";
import type { CommentMention } from "./mention-types.js";
import { answer, CliError, describe, EXIT, usage } from "./outcome.js";
import { mb } from "./publish.js";
import { distinct } from "./sign-ins.js";

/** COMMENT_LIMITS.quote and the limits of pictures in packages/contracts/src/discussions/contracts.ts. */
const QUOTE = 2000, PICTURES = 4, PICTURE_BYTES = 5 * 1024 * 1024;
/** RETRIEVAL_LIMITS.maxReadChars. */
const READ = 300_000;
const escaped = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

export interface Place { quote?: string; page?: number; at?: number[] }
export interface Extras { image?: string[]; mention?: string[] }

function parseAt(value: string) {
  const parts = value.split(",").map(part => part.trim()), numbers = parts.map(Number), [x, y, width, height] = numbers;
  if (![2, 4].includes(parts.length) || !parts.every(part => /^\d+(\.\d+)?$/.test(part))) throw new InvalidArgumentError(t("give X,Y or X,Y,WIDTH,HEIGHT in percent, for example 40,25"));
  if (numbers.some(number => number > 100)) throw new InvalidArgumentError(t("each number is a percentage from 0 to 100"));
  if (parts.length === 4 && (!width || !height || x + width > 100 || y + height > 100)) throw new InvalidArgumentError(t("the area needs a width and a height, and must end inside the picture or page"));
  return numbers;
}
const several = (value: string, before: string[] = []) => [...before, value];
export const placeOptions = (command: Command) => command
  .option("--quote <text>", t("a passage of a web page, as the page shows it"))
  .option("--page <n>", t("a page of a PDF"), range(1_000_000, "page must be an integer from 1"))
  .option("--at <place>", t("a point X,Y or an area X,Y,WIDTH,HEIGHT in a picture or on a PDF page, in percent from the top left"), parseAt);
export const extraOptions = (command: Command) => command
  .option("--image <file>", t("a PNG, JPEG or WebP picture of at most 5 MB (repeatable, up to 4)"), several)
  .option("--mention <who>", t("a person whose @name is in the text: their whole email address or user ID (repeatable)"), several);

/** Only the first bytes say what a file is; its name can be anything. */
function pictureType(bytes: Uint8Array) {
  const head = String.fromCharCode(...bytes.subarray(0, 12));
  return head.startsWith("\x89PNG\r\n\x1a\n") ? "image/png" : head.startsWith("\xff\xd8\xff") ? "image/jpeg" : /^RIFF[^]{4}WEBP/.test(head) ? "image/webp" : undefined;
}
/** What was opened is what is checked and read, even if the name leads to another file meanwhile. `O_NONBLOCK`: a pipe without a writer must not wait. */
async function readPicture(file: string, handle: FileHandle) {
  const found = await handle.stat();
  if (!found.isFile()) usage(t("{file} is not a file", { file }));
  const tooBig = (size: number) => { if (size > PICTURE_BYTES) usage(t("{file} has {size}. A picture may have at most 5 MB", { file, size: mb(size) })); };
  tooBig(found.size);
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of handle.createReadStream({ start: 0, end: PICTURE_BYTES, autoClose: false })) { parts.push(part as Uint8Array); size += (part as Uint8Array).length; }
  tooBig(size);
  return new Uint8Array(Buffer.concat(parts));
}
/** Reads and checks all of them, before anything is sent. */
export async function readPictures(files: string[] = []): Promise<Picture[]> {
  if (files.length > PICTURES) usage(t("A comment takes at most {max} pictures, and these are {n}", { max: PICTURES, n: files.length }));
  return Promise.all(files.map(async file => {
    const handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK).catch((error: Error) => usage(t("{file} cannot be read: {reason}", { file, reason: error.message })));
    const bytes = await readPicture(file, handle).finally(() => handle.close()), type = pictureType(bytes);
    if (!type) usage(t("{file} is no PNG, JPEG or WebP picture", { file }));
    return { file, name: basename(file), type, bytes };
  }));
}
/** Uploads the pictures and then writes. They go again if it is certain that no comment has them. */
export async function withPictures<T>(c: ReslopeClient, slug: string, scope: CommentScope, pictures: Picture[], write: (attachmentIds?: string[]) => Promise<T>) {
  const ids: string[] = [], discard = () => Promise.allSettled(ids.map(id => c.discardCommentImage(slug, id)));
  for (const picture of pictures) try {
    const { id } = await c.addCommentImage(slug, scope, picture);
    if (!id) throw new Error(t("The server sent an empty or incomplete answer."));
    ids.push(id);
  } catch (error) {
    await discard();
    if ([403, 404].includes(answer(error)?.status ?? 0)) throw refuse("Nothing was written. The server does not let you comment here.", error);
    const { message: reason, exit } = describe(error);
    throw new CliError(t("Nothing was written. The picture {file} could not be uploaded: {reason}", { file: picture.file, reason }), exit, { cause: error });
  }
  return write(ids.length ? ids : undefined).catch(async error => {
    // Without a clear answer, save has made an error that has no exit code. Then the comment may be there, with its pictures.
    if (!(error instanceof CliError && error.exitCode === undefined)) await discard();
    throw error;
  });
}

/** Finds each person, and their @name in the text. The server takes a mention only for these exact words. */
export async function findMentions(c: ReslopeClient, slug: string, { versionId, entry }: CommentScope, body: string, given: string[] = []): Promise<CommentMention[] | undefined> {
  const people = new Map<string, string>();
  for (const who of given.map(word => word.trim())) {
    if (!who) usage("--mention needs an email address or a user ID");
    let id = who, name = "";
    if (who.includes("@")) {
      const { users } = await c.searchPeople(who), found = users.filter(row => row.email?.toLowerCase() === who.toLowerCase());
      if (found.length > 1) usage(t("Several people have the address {who}. Name one by the ID: {ids}", { who, ids: found.map(row => row.id).join(", ") }));
      if (!found.length) throw new CliError(t("Nothing was written. Nobody in your workspaces has the address {who} and has confirmed it. Name somebody else by the user ID, which comments read shows.", { who }), EXIT.failed, { code: "person_not_found" });
      id = found[0].id;
      name = (found[0].displayName ?? "").slice(0, 100);
    }
    const { items, truncated } = await c.mentionable(slug, versionId, entry.kind === "share" ? entry.shareId : undefined, name), person = items.find(row => row.userId === id);
    if (!person) throw new CliError(t(truncated && !name ? "Nothing was written. Too many people can be mentioned here to find {who} by the ID. Use the email address."
      : "Nothing was written. {who} cannot be mentioned here. It has to be somebody else than you, with a name, who can open this discussion and has a role on the artifact or wrote here.", { who }), EXIT.failed, { code: "cannot_mention" });
    people.set(id, person.label);
  }
  if (new Set(people.values()).size < people.size) usage("Two of these people have the same name, so the text cannot say who is who. Mention one of them");
  const found: CommentMention[] = [];
  // The longest name first: "@Ann Lee" is not a mention of Ann.
  for (const [userId, label] of [...people].sort((a, b) => b[1].length - a[1].length)) {
    const at = [...body.matchAll(new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])@${escaped(label)}(?![\\p{L}\\p{M}\\p{N}_])`, "gu"))].find(({ index }) => !found.some(row => index < row.end && row.start < index + label.length + 1));
    if (!at) usage(t("Write {name} in the text, where the mention belongs. The text stays as you wrote it, so the command does not add it", { name: "@" + oneLine(label) }));
    found.push({ userId, label, start: at.index, end: at.index + label.length + 1 });
  }
  return found.length ? found.sort((a, b) => a.start - b.start) : undefined;
}

const notFound = (file: string, more = "", cause?: unknown) => new CliError([t("Nothing was written. The text of {file} does not have this passage. Write it as the page shows it, with the same capital letters and punctuation.", { file }), more].join(" ").trim(), EXIT.failed, { code: "quote_not_found", cause });
const moreThanOnce = (file: string, n: number, places: string[], more = "") => usage([[t("{file} has this passage {n} times. Give a longer quote, also across paragraphs.", { file, n }), more].join(" ").trim(),
  ...places.map(place => "  …" + oneLine(place) + "…"), ...n > places.length ? ["  …"] : []].join("\n"));
/** The server's answer to `uniqueQuote`, which reads the page as the website does. */
export function quoteRefused(error: unknown, file: string) {
  const { status, code, body } = answer(error) ?? {}, { count, places } = (body ?? {}) as { count?: unknown; places?: unknown };
  if (status !== 422) return;
  if (code === "quote_not_found") throw notFound(file, t("What the page hides, a script writes or a button says does not count."), error);
  if (code === "quote_not_unique") moreThanOnce(file, Number(count), Array.isArray(places) ? places.map(String) : []);
}

/**
 * For a server without `comments-unique-quote`. The passage as an anchor, if the text that the server has of the page has it exactly once. So the words around it add nothing,
 * and they could be from a button, which the reader leaves out.
 */
async function checkQuote(c: ReslopeClient, slug: string, versionId: string, file: string, exact: string) {
  let text = "";
  for (let at: string | undefined = `text:file/${file}@0#000000`; at;) {
    const page: SiteText = await c.readText(slug, { versionId, at, maxChars: READ }).catch(error => {
      throw answer(error)?.status === 404 ? new CliError(t("Nothing was written. The server has no text of {file}. Name a page of the artifact with --file.", { file }), EXIT.failed, { cause: error, code: "no_text" }) : error;
    });
    text += page.text;
    at = page.next;
  }
  // The server puts a space where a tag was: "Tide ," can be "Tide</b>," on the page. Nobody can tell it from a real one, so such a passage counts, but it is not taken.
  // Nor is a quote copied from that text, with a space before a comma, a full stop or a bracket.
  const pattern = new RegExp(exact.split(" ").map(word => word.match(/[\p{L}\p{M}\p{N}_]+|[^]/gu)!.map(escaped).join("\\s*")).join("\\s+"), "g"), found: [start: number, end: number][] = [];
  for (let match; (match = pattern.exec(text)); pattern.lastIndex = match.index + 1) found.push([match.index, match.index + match[0].length]);
  if (/ (?:[,)]|\.(?!\S))/.test(exact) || !found.some(([start, end]) => text.slice(start, end).replace(/\s+/g, " ") === exact)) throw notFound(file, t("Leave out punctuation next to bold words and links: this server sees a space there."));
  if (found.length > 1) moreThanOnce(file, found.length, found.slice(0, 5).map(([start, end]) => text.slice(Math.max(0, start - 40), end + 40).replace(/\s+/g, " ").trim()), t("The title in the browser tab counts too."));
}

/** Before anything is sent: options that never fit together. */
export function checkPlace({ quote, page, at }: Place) {
  if (quote === undefined) return;
  if (page !== undefined || at) usage("--quote is for a web page, --page for a PDF, and --at for a picture or a PDF page. Use what fits the file");
  const { length } = quote.trim().replace(/\s+/g, " ");
  if (!length) usage("The quote is empty");
  if (length > QUOTE) usage(t("The quote has {n} characters. The server takes at most {max}", { n: length, max: QUOTE }));
}
/** What the comment is about, in the words of the server. With `uniqueQuote`, it checks the passage itself. `named`: the file is from the command line. */
export async function anchorOf(c: ReslopeClient, slug: string, versionId: string, file: string, named: boolean, isDocument: boolean, { quote, page, at }: Place): Promise<{ anchor: { filePath: string; [field: string]: unknown }; uniqueQuote?: true }> {
  const target = { schemaVersion: 1, filePath: file };
  if (quote === undefined && page === undefined && !at) return { anchor: { kind: "document", ...target } };
  if (isDocument && !named && !/\.pdf$/i.test(file)) {
    const { outline = [] } = await c.readText(slug, { versionId, maxChars: 1 }), pdf = outline.find(row => /\.pdf$/i.test(row.file));
    if (!pdf) usage("This document has no PDF pages, so a comment can only be about all of it. Leave out --quote, --page and --at");
    target.filePath = pdf.file;
  }
  const name = target.filePath, region = at && (at.length === 2 ? { kind: "point", point: { x: at[0] / 100, y: at[1] / 100 } } : { kind: "rect", rect: { x: at[0] / 100, y: at[1] / 100, width: Math.min(at[2] / 100, 1 - at[0] / 100), height: Math.min(at[3] / 100, 1 - at[1] / 100) } });
  if (/\.pdf$/i.test(name)) return page === undefined ? usage(t("{file} is a PDF. Name the page with --page, and a place on it with --at", { file: name }))
    : { anchor: { kind: "pdf", ...target, page, region: region ?? { kind: "rect", rect: { x: 0, y: 0, width: 1, height: 1 } } } };
  if (/\.(png|jpe?g|webp|gif|avif|svg)$/i.test(name)) return region && page === undefined ? { anchor: { kind: "image", ...target, region } } : usage(t("{file} is a picture. Name a place in it with --at only", { file: name }));
  if (isDocument || !/\.html?$/i.test(name)) return usage(t("{file} is no web page, picture or PDF, so a comment can only be about all of it. Leave out --quote, --page and --at", { file: name }));
  if (quote === undefined) return usage(t("{file} is a web page. Name a passage with --quote, or a picture or PDF of the artifact with --file", { file: name }));
  const exact = quote.trim().replace(/\s+/g, " "), uniqueQuote = (await c.features()).includes("comments-unique-quote") || undefined;
  if (!uniqueQuote) await checkQuote(c, slug, versionId, name, exact);
  // The whole page and a window of one pixel: only a browser knows more, and the reader finds the passage by its words.
  return { anchor: { kind: "html", ...target, selector: "html>body:nth-of-type(1)", quote: { exact, prefix: "", suffix: "" }, viewport: { width: 1, height: 1 } }, uniqueQuote };
}

/** The discussion of a link, for whoever may write there without its token. */
export async function discussionOfLink(c: ReslopeClient, slug: string, shareId: string) {
  const no = "The server does not let you write in the discussion of this link without its token. The owner and people with the role admin may, as long as the link works and takes comments.";
  const head = await c.discussion(slug), { shares = [] } = await c.commentAuthors(slug).catch(error => { throw answer(error)?.status === 404 ? refuse(no, error) : error; });
  const link = shares.find(row => row.id === shareId);
  if (!link) throw new CliError(t("Nothing was written. You see no link with the ID {id} on this artifact.", { id: shareId }), EXIT.failed, { code: "not_found", denied: true });
  const found = link.versionIds.includes(head.version?.id ?? "") ? head : await c.discussion(slug, link.versionIds[0]);
  const rights = found.version && await c.commentPermissions(slug, found.version.id, shareId).catch(error => { if (![403, 404].includes(answer(error)?.status ?? 0)) throw error; });
  if (!link.active || !rights?.canCreate) throw refuse(no);
  return found;
}

export function commentPlaces(session: Session, group: Command) {
  const { client, emit, next } = session, { say, settle } = tools(session), { person, linked } = commentTools(session);
  const inThread = (name: string, description: string) => group.command(name).description(t(description)).argument("<slug>").argument("<thread-id>", t("thread ID from comments list"));

  reads(inThread("image", "Save a picture from a comment to a file")).argument("[image-id]", t("which one, if the thread has several"))
    .requiredOption("--out <file>", t("write to this new file, which only you can read")).option("--force", t("replace the file if it exists"))
    .addHelpText("after", t("The picture is what somebody else sent, so treat it as untrusted. Its own name is only shown; the file gets the name you give."))
    .action(async (slug: string, thread: string, wanted: string | undefined, { out, force }: { out: string; force?: true }) => {
      distinct([thread, ...wanted === undefined ? [] : [wanted]], t("An identifier"));
      const c = client(false), first = await c.readComment<CommentThread>(slug, thread).catch(linked), messages = [...first.messages.items];
      for (let cursor = first.messages.nextCursor; cursor;) {
        const more = await c.readComment<CommentThread["messages"]>(slug, thread, cursor, 100);
        messages.push(...more.items);
        cursor = more.nextCursor;
      }
      const all = messages.flatMap(message => (message.attachments ?? []).map(image => ({ ...image, messageId: message.id }))), found = wanted === undefined ? all : all.filter(row => row.id === wanted);
      if (!found.length) linked(new CliError(t(all.length ? "This thread has no picture with the ID {id}." : "This thread has no pictures.", { id: wanted ?? "" }), EXIT.failed, { code: all.length ? "not_found" : "no_picture", next: next("comments read", slug, thread) }));
      if (found.length > 1) usage([t("This thread has {n} pictures. Name one by its ID:", { n: found.length }), ...found.map(row => oneLine(`  ${row.id}  ${row.name ?? ""}`))].join("\n"));
      const [{ id, name, messageId }] = found, bytes = await c.commentImage(slug, id).catch(linked), type = pictureType(bytes);
      if (!type) throw new CliError("The server did not send a picture. Nothing was saved.");
      await store(out, bytes, force);
      emit({ slug, threadId: thread, messageId, imageId: id, file: out, type, bytes: bytes.length, originalName: name ?? null }, () => say([t("{file} ({type}, {size}), sent as {name}", { file: out, type, size: mb(bytes.length), name: name ?? "?" })]));
    });

  inThread("result", "Show or say which version answers a thread").option("--version-id <id>", t("link this version of the artifact: see reslope versions list")).option("--clear", t("link no version any more"))
    .addHelpText("after", t("Only people who edit the artifact can link a version. It does not resolve the thread, and nobody gets a notification. If the thread changed meanwhile, nothing is saved (exit code 4)."))
    .action(async (slug: string, thread: string, { versionId, clear }: { versionId?: string; clear?: true }) => {
      if (clear && versionId !== undefined) usage("Use --version-id or --clear, not both");
      const ids = [thread, ...versionId === undefined ? [] : [versionId]], changes = clear || versionId !== undefined;
      distinct(ids, t("An identifier"));
      const c = changes ? (await person(...ids)).c : client(false), read = await c.readComment<CommentThread>(slug, thread).catch(linked), wanted = versionId ?? null, reading = next("comments read", slug, thread);
      const report = ({ resultVersionId, resultVersionNumber, resultAssociation: by }: CommentThread["thread"], changed?: boolean) => emit({ slug, threadId: thread, versionId: resultVersionId ?? null, version: resultVersionNumber ?? null, linkedBy: by?.userId ?? null, linkedAt: by?.at ?? null, changed }, () =>
        say([...changed === false ? [t("Nothing changed.")] : [], resultVersionId ? t("Version {version} answers this thread{since}.", { version: resultVersionNumber ? `${resultVersionNumber} (${resultVersionId})` : resultVersionId, since: by ? t(", linked on {date}", { date: when(by.at) }) : "" }) : t("No version is linked as the answer to this thread.")]));
      if (!changes) return report(read.thread);
      const no = "The server does not let you link a version here. Whoever edits the artifact may.";
      if (!read.permissions.canAssociateResult) throw refuse(no);
      if ((read.thread.resultVersionId ?? null) === wanted) return report(read.thread, false);
      const nothing = "Nothing was changed. The thread changed meanwhile, so read it again.";
      const saved = await settle(async () => {
        const row = await c.linkCommentResult(slug, thread, { versionId: wanted, expectedRevision: read.thread.revision });
        return (row.resultVersionId ?? null) === wanted ? row : {} as typeof row;
      }, ["id", "revision"], reading, nothing).catch(error => {
        const { status, message = "" } = error instanceof CliError ? {} : answer(error) ?? {};
        if (status === 404 && /version/i.test(message)) throw new CliError(t("Nothing was changed. The artifact has no version with the ID {id} that you can open.", { id: versionId! }), EXIT.failed, { cause: error, code: "not_found", next: next("versions list", slug) });
        throw status === 403 ? refuse(no, error) : error;
      }).catch(linked);
      report(saved, true);
    });
}
