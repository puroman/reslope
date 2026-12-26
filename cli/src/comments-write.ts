/** `reslope comments add`, `reply`, `edit`, `delete`, `resolve`, `reopen` and `react`: taking part in a discussion under one's own name. */
import { randomUUID } from "node:crypto";
import { type Command, InvalidArgumentError } from "commander";
import { z } from "zod";
import { when } from "./admin-shared.js";
import { safeRelativePath } from "./archive.js";
import { quote } from "./arguments.js";
import type { Session } from "./cli.js";
import type { CommentEntry, CommentMessage, CommentScope, CommentThread, ReslopeClient } from "./client.js";
import { anchorOf, checkPlace, commentPlaces, discussionOfLink, type Extras, extraOptions, findMentions, type Place, placeOptions, quoteRefused, readPictures, withPictures } from "./comments-places.js";
import { t } from "./i18n.js";
import { tools } from "./library.js";
import { type CommentMention, rebaseMentions } from "./mention-types.js";
import { answer, CliError, describe, EXIT, usage } from "./outcome.js";
import { distinct } from "./sign-ins.js";

/** COMMENT_LIMITS.body in packages/contracts/src/discussions/contracts.ts. The server counts without the space around the text. */
const LIMIT = 10_000;

/** One sign that a person sees. The server knows the exact list. */
function parseEmoji(value: string) {
  const signs = [...new Intl.Segmenter().segment(value)];
  if (signs.length === 1 && value.length <= 128 && /\p{Extended_Pictographic}|\p{Regional_Indicator}{2}|\u20e3/u.test(value)) return value;
  throw new InvalidArgumentError(t("give one emoji, for example 👍"));
}
function parseRequestId(value: string) {
  if (z.uuid().safeParse(value).success) return value;
  throw new InvalidArgumentError(t("expected a UUID"));
}
/** The server saves some emoji with a variation selector and some without. */
const plainEmoji = (emoji: string) => emoji.replaceAll("\ufe0f", "");

/** What a list shows of a message. */
function summary({ id, authorUserId, authorDisplayName, createdAt, content, attachments = [] }: CommentMessage) {
  const line = content.state === "visible" ? content.body.split("\n").find(line => line.trim())?.trim() ?? "" : "";
  return { id, author: authorDisplayName || authorUserId, createdAt, firstLine: line.length > 200 ? line.slice(0, 200) + "…" : line, images: attachments.length };
}

export const refuse = (message: string, cause?: unknown) => answer(cause)?.code === "insufficient_scope" ? new CliError("", undefined, { cause }) : new CliError(t(message) + " " + t("Comments may also be off or limited here, an administrator may have taken the artifact down, or this sign-in may only read."),
  EXIT.failed, { cause, denied: true, ...!cause && { code: "forbidden" } });

/** What reading and writing share. */
export function commentTools({ client, shareNotice }: Session) {
  /** A comment carries the name of a person, and the operator token has none. */
  async function person(...ids: string[]) {
    distinct(ids, t("An identifier"));
    const c = client(), { user, operator } = await c.me();
    if (!user && operator) usage("The operator token has no name, so it cannot take part in a discussion. Sign in as a person with reslope login");
    return { c, user };
  }
  /** Whoever came through a link needs its token again for the command in `next`. */
  function linked(error: unknown): never {
    const notice = shareNotice();
    throw notice && error instanceof CliError && error.detail.next ? new CliError(error.message + "\n" + notice, error.exitCode, error.detail) : error;
  }
  return { person, linked };
}

export function commentWriting(session: Session) {
  const { program, emit, io, next, context, confirmation } = session, { say, save, look, settle } = tools(session), { person, linked } = commentTools(session);
  const group = program.commands.find(command => command.name() === "comments")!;
  const reading = (slug: string, thread: string) => next("comments read", slug, thread);
  const open = async (...ids: string[]) => (await person(...ids)).c;
  async function words(text: string) {
    const body = (text === "-" ? await io.stdin() : text).trim(), { length } = body;
    if (!length) usage("The text is empty");
    if (length > LIMIT) usage(t("The text has {n} characters. The server takes at most {max}", { n: length, max: LIMIT }));
    return body;
  }
  /** Reads until it finds the message. */
  async function find(c: ReslopeClient, slug: string, thread: string, id: string) {
    let { messages: page, permissions: { messages: rights } } = await c.readComment<CommentThread>(slug, thread);
    for (;;) {
      const message = page.items.find(row => row.id === id);
      if (message) return { message, rights: rights[id] };
      if (!page.nextCursor) return linked(new CliError(t("This thread has no message with the ID {id}.", { id }), EXIT.failed, { code: "not_found", next: reading(slug, thread) }));
      const more = await c.readComment<CommentThread["messages"] & { permissions: typeof rights }>(slug, thread, page.nextCursor, 100);
      [page, rights] = [more, more.permissions];
    }
  }
  /** Changes a message that the first look allowed to change. The server also answers 403 when somebody has deleted it since. */
  async function change(c: ReslopeClient, [slug, thread, id]: [string, string, string], send: () => Promise<CommentMessage>, nothing: string, refused: string) {
    await settle(send, ["id", "content"], reading(slug, thread), nothing + " The message changed meanwhile, so read it again.").catch(async error => {
      if (answer(error)?.status !== 403) throw error;
      const now = await find(c, slug, thread, id).catch(() => undefined);
      throw now?.message.content.state === "deleted" ? new CliError(nothing + " Somebody deleted the message meanwhile.", EXIT.changed, { next: reading(slug, thread) }) : refuse(refused, error);
    }).catch(linked);
  }
  /** Sends a new comment. The client repeats it with the same ID, so the server writes it once. */
  async function write<T extends object>(send: (clientRequestId: string) => Promise<T>, need: (keyof T)[], command: string, id: string = randomUUID(), pictures = false) {
    const doubt = () => t("The server did not confirm the comment, so it may have been written. Look before you repeat it: {command}\nWith --request-id {id}, the same command never writes a second one.", { command, id })
      + (pictures ? " " + t("If the comment is there, it then ends with exit code 4, because the pictures would be new ones.") : "");
    return save(() => send(id), { need, next: command, doubt }).catch(error => {
      const status = answer(error)?.status;
      if (error instanceof CliError) throw error;
      if (status === 409 && answer(error)?.code !== "image_unavailable") throw new CliError(t(pictures ? "Nothing was written now: this request ID was used before, for the same comment or another one. Pictures get a new ID with each try, so the server cannot tell. That comment can be in another version or thread than the one this shows: {command}"
        : "Nothing was written now: this request ID was used before, for another text, file, version or thread. That comment can be in another version or thread than the one this shows: {command}", { command }), EXIT.changed, { cause: error, next: command });
      throw status === 403 ? refuse("The server does not let you comment here.", error) : error;
    }).catch(linked);
  }

  const text = t("the text, or - to read it from standard input"), named = t("It appears under the name of the signed-in person.");
  const limits = t("The text is plain: markup is shown as it is typed, and an @name mentions somebody only with --mention. It has at most 10,000 characters.");
  const inThread = (name: string, description: string) => group.command(name).description(t(description)).argument("<slug>").argument("<thread-id>", t("thread ID from comments list"));
  const onMessage = (name: string, description: string) => inThread(name, description).argument("<message-id>", t("message ID from comments read"));
  const repeatable = (command: Command) => command.option("--request-id <uuid>", t("a UUID of your own: the same command with the same ID never writes a second comment"), parseRequestId);

  const mentioning = t("Whoever you mention with --mention gets a notification in Reslope. Their name has to be in the text, as @name.");
  extraOptions(repeatable(placeOptions(group.command("add").description(t("Start a thread about the artifact, one of its files or an exact place, on its current version")).argument("<slug>").argument("<text>", text)
    .option("--file <path>", t("the page, picture or PDF of a folder it is about (default: the first page)")))))
    .option("--share-id <id>", t("write in the discussion of this link without its token, on the version it shows. For the owner and people with the role admin"))
    .addHelpText("after", [named, limits, t("Reslope tells nobody else about a new thread. People see it when they look at the comments."), mentioning, t("--quote must stand in the page exactly once; a line break counts as a space. The website marks the passage by its words. The server does not see text that a script writes, and the website cannot mark text that a stylesheet hides or that comes after the first 100,000 characters. A folder needs --file for a picture or a PDF.")].join(" "))
    .action(async (slug: string, given: string, { file, requestId, shareId, image, mention, ...place }: { file?: string; requestId?: string; shareId?: string } & Place & Extras) => {
      checkPlace(place);
      if (shareId !== undefined && context().shareToken) usage("--share-id is for a link whose token you do not have. Leave out one of the two");
      const body = await words(given), pictures = await readPictures(image), c = await open(slug, ...shareId === undefined ? [] : [shareId]);
      const { discussion, version, kind } = await (shareId === undefined ? c.discussion(slug) : discussionOfLink(c, slug, shareId)), versionId = version?.id;
      if (!discussion?.siteId || !versionId) throw new CliError("Nothing was written. The server did not say where the comments of this artifact are.", EXIT.failed, { code: "not_supported" });
      let filePath = discussion.filePath, entry: CommentEntry = shareId === undefined ? { kind: "main" } : { kind: "share", shareId };
      if (file !== undefined) try { filePath = safeRelativePath(file, discussion.packagePaths); } catch (error) { usage((error as Error).message); }
      if (context().shareToken) {
        const scope = (await c.listComments(slug, { limit: 1 })).scope as { versionId: string; entry: CommentEntry };
        if (scope.versionId !== versionId) linked(new CliError("Nothing was written. There is a new version meanwhile, so read it first.", EXIT.changed, { next: next("read", slug) }));
        entry = scope.entry;
      }
      const scope: CommentScope = { siteId: discussion.siteId, versionId, entry }, { anchor, uniqueQuote } = await anchorOf(c, slug, versionId, filePath, file !== undefined, kind === "document", place);
      const mentions = await findMentions(c, slug, scope, body, mention);
      // With the ID of the link, the list fails without its token instead of showing the main discussion.
      const listing = next(["comments list --version-id=" + quote(versionId), ...entry.kind === "share" ? ["--share-id=" + quote(entry.shareId), ...shareId === undefined ? [] : ["--aggregate"]] : []].join(" "), slug);
      const { thread, messages } = await withPictures(c, slug, scope, pictures, attachmentIds =>
        write(clientRequestId => c.addComment(slug, { scope, clientRequestId, anchor, uniqueQuote, body, mentions, attachmentIds }), ["thread", "messages"], listing, requestId, !!attachmentIds)).catch(error => {
        if (uniqueQuote) quoteRefused(error, anchor.filePath);
        // The artifact was there just now, so it is the discussion that this person cannot open.
        throw !(error instanceof CliError) && answer(error)?.status === 404 ? refuse("The server does not let you comment here.", error) : error;
      });
      const passage = place.quote === undefined ? undefined : thread.context?.excerpt ?? null;
      emit({ slug, threadId: thread.id, messageId: messages.items[0]?.id, versionId, file: anchor.filePath, shareId: entry.kind === "share" ? entry.shareId : null, passage, page: place.page, at: place.at, images: pictures.length || undefined, mentioned: mentions?.map(row => row.userId) },
        () => say([t("Comment written about {file}. Thread: {thread}", { file: anchor.filePath, thread: thread.id }), ...passage === null ? [t("The server does not find the passage in what the page itself shows, so the website cannot mark it.")] : []]));
    });

  extraOptions(repeatable(inThread("reply", "Answer in a thread").argument("<text>", text)))
    .addHelpText("after", [named, limits, t("Everybody who follows the thread gets a notification in Reslope, except you. Whoever writes in a thread follows it, unless they chose not to. A resolved thread stays resolved."), mentioning].join(" "))
    .action(async (slug: string, thread: string, given: string, { requestId, image, mention }: { requestId?: string } & Extras) => {
      const body = await words(given), pictures = await readPictures(image), c = await open(slug, thread), send = (mentions?: CommentMention[], attachmentIds?: string[]) =>
        write(clientRequestId => c.replyComment(slug, thread, { clientRequestId, body, mentions, attachmentIds }), ["id"], reading(slug, thread), requestId, !!attachmentIds);
      async function withExtras() {
        const { space: { siteId, versionId, entry } } = await c.readComment<CommentThread>(slug, thread).catch(linked), scope = { siteId, versionId, entry }, mentions = await findMentions(c, slug, scope, body, mention);
        return { mentions, ...await withPictures(c, slug, scope, pictures, ids => send(mentions, ids)) };
      }
      const { id, mentions } = pictures.length || mention ? await withExtras() : { mentions: undefined, ...await send() };
      emit({ slug, threadId: thread, messageId: id, images: pictures.length || undefined, mentioned: mentions?.map(row => row.userId) }, () => say([t("Answer written. Message: {id}", { id })]));
    });

  commentPlaces(session, group);

  onMessage("edit", "Replace the text of your own message. Its images stay").argument("<text>", text)
    .addHelpText("after", t("The mentions in the unchanged beginning and end of the text stay; the command names those that went. Nobody gets a notification about the change. If the message changed meanwhile, nothing is saved (exit code 4). The text has at most 10,000 characters."))
    .action(async (slug: string, thread: string, id: string, given: string) => {
      const body = await words(given), c = await open(slug, thread, id), { message: { content, revision }, rights } = await find(c, slug, thread, id), place = { slug, threadId: thread, messageId: id };
      if (content.state === "deleted") throw new CliError("This message was deleted, so it has no text to change.", EXIT.failed, { code: "deleted" });
      const refused = "The server does not let you change this message. Only its author may.";
      if (!rights?.canEdit) throw refuse(refused);
      if (content.body === body) return emit({ ...place, changed: false }, () => say([t("Nothing changed: the message has this text already.")]));
      const before = content.mentions ?? [], mentions = rebaseMentions(content.body, body, before), gone = [...new Set(before.map(row => row.userId))].filter(user => !mentions.some(row => row.userId === user));
      const mentionsRemoved = gone.map(user => before.find(row => row.userId === user)!.label);
      await change(c, [slug, thread, id], () => c.editComment(slug, thread, id, { expectedRevision: revision, body, mentions, bodyFormat: content.format }), "Nothing was saved.", refused);
      emit({ ...place, changed: true, mentionsRemoved }, () => say([t("Message changed."), ...gone.length ? [t("Not mentioned any more: {names}", { names: mentionsRemoved.join(", ") })] : []]));
    });

  onMessage("delete", "Delete a message: your own, or any if you edit or run the artifact")
    .option("--dry-run", t("show what would be deleted, and delete nothing")).option("--yes", t("do it without asking"))
    .addHelpText("after", t("It shows the message first. Without --yes it asks in a terminal, and stops with exit code 2 elsewhere and with --json. The thread and its answers stay, also when its first message goes."))
    .action(async (slug: string, thread: string, id: string, { dryRun, yes }: { dryRun?: true; yes?: true }) => {
      const confirm = confirmation(yes ?? dryRun), c = await open(slug, thread, id), { message, rights } = await find(c, slug, thread, id), row = summary(message), place = { slug, threadId: thread, message: row };
      if (message.content.state === "deleted") return emit({ ...place, changed: false }, () => say([t("Nothing changed: the message was deleted already.")]));
      const refused = "The server does not let you delete this message. Its author may, and whoever edits or runs the artifact.";
      if (!rights?.canDelete) throw refuse(refused);
      const shown = [t("{author}, {date}: {text}", { author: row.author, date: when(row.createdAt), text: row.firstLine || t("(only an image)") }), ...row.images ? [t("Images: {n}", { n: row.images })] : []];
      const effects = [t("Its text, images and mentions go, and you cannot bring them back."), t("In its place people see that a comment was deleted, with the name of its author and the date."),
        ...message.isRoot ? [t("It is the first message. The thread and its answers stay, but the passage and the place in the page that it was about go too.")] : []];
      const report = (head: string) => emit({ ...place, changed: true, effects, dryRun }, () => say([t(head), ...[...shown, ...effects].map(line => "  " + line)]));
      if (dryRun) return report("Nothing was sent. This would be deleted:");
      await confirm([t("Delete this message?"), ...shown, ...effects]);
      await change(c, [slug, thread, id], () => c.deleteComment(slug, thread, id, message.revision), "Nothing was deleted.", refused);
      report("Deleted:");
    });

  for (const [name, status, description, done, already] of [
    ["resolve", "resolved", "Mark threads as resolved", "resolved", "was resolved already"], ["reopen", "open", "Open resolved threads again", "open again", "was open already"],
  ] as const) group.command(name).description(t(description)).argument("<slug>").argument("<thread-id...>", t("thread IDs from comments list"))
    .addHelpText("after", t("Whoever started a thread may do it, and whoever edits or runs the artifact. Nobody gets a notification. Each thread is changed on its own: if some fail, the others are still changed, and the exit code is 5."))
    .action(async (slug: string, given: string[]) => {
      const ids = distinct(given, t("A thread ID")), c = await open(slug), failures: unknown[] = [];
      const threads: { id: string; changed: boolean | null; error?: { code: string; message: string } }[] = [];
      for (const id of ids) try {
        const { thread: { resolution, revision }, permissions } = await c.readComment<CommentThread>(slug, id), changed = resolution.status !== status;
        if (changed) {
          if (!permissions[status === "open" ? "canReopen" : "canResolve"]) throw refuse("The server does not let you do this. Whoever started the thread may, and whoever edits or runs the artifact.");
          await settle(() => c.setCommentStatus(slug, id, { status, expectedRevision: revision }), ["id", "resolution"], reading(slug, id), "Nothing was changed. The thread changed meanwhile, so read it again.").catch(linked);
        }
        threads.push({ id, changed });
      } catch (error) {
        if (ids.length === 1) throw error;
        const { code, message } = describe(error);
        failures.push(error);
        // Only without a clear answer, save has made an error that has no exit code.
        threads.push({ id, changed: error instanceof CliError && error.exitCode === undefined ? null : false, error: { code, message } });
      }
      emit({ slug, status, threads, changed: threads.some(row => row.changed) || (threads.some(row => row.changed === null) ? null : false) },
        () => say(threads.map(({ id, changed, error }) => `${id}  ${error ? t(changed === null ? "unclear: {reason}" : "failed: {reason}", { reason: error.message }) : t(changed ? done : already)}`)));
      if (!failures.length) return;
      const { exit, code, denied } = describe(failures[0]), rest = { cause: failures[0], next: next("comments list", slug) }, message = t("Threads that failed: {n} of {total}.", { n: failures.length, total: ids.length });
      linked(failures.length < ids.length ? new CliError(message, EXIT.partly, rest) : new CliError(message, exit, { ...rest, code, denied }));
    });

  onMessage("react", "Add an emoji to a message, or take yours back").argument("<emoji>", t("one emoji"), parseEmoji).option("--remove", t("take your emoji back"))
    .addHelpText("after", t("People see how many reacted, not who. Nobody gets a notification."))
    .action(async (slug: string, thread: string, id: string, emoji: string, { remove }: { remove?: true }) => {
      const c = await open(slug, thread, id), { message } = await find(c, slug, thread, id), report = (changed: boolean, line: string) => emit({ slug, threadId: thread, messageId: id, emoji, reacted: !remove, changed }, () => say([t(line, { emoji })]));
      if (message.content.state === "deleted") throw new CliError("This message was deleted, so nobody can react to it.", EXIT.failed, { code: "deleted" });
      const as = (rows: CommentMessage["reactions"] = []) => rows.some(row => row.reacted && plainEmoji(row.emoji) === plainEmoji(emoji)) === !remove;
      if (as(message.reactions)) return report(false, remove ? "Nothing changed: you have no {emoji} on this message." : "Nothing changed: your {emoji} is there already.");
      // Without any reaction left, the server answers with an empty list.
      await save(async () => { const rows = await c.reactToComment(slug, thread, id, { emoji, reacted: !remove }); return { ok: Array.isArray(rows) && as(rows) || undefined }; }, { need: ["ok"], ...look(reading(slug, thread)) }).catch(error => {
        const status = error instanceof CliError ? undefined : answer(error)?.status;
        // The server's 409 means too many different emoji, not that something changed meanwhile.
        throw status === 409 ? new CliError(describe(error).message, EXIT.failed, { cause: error, code: "too_many_reactions" }) : status === 403 ? refuse("The server does not let you react here.", error) : error;
      }).catch(linked);
      report(true, remove ? "Took back your {emoji}." : "Reacted with {emoji}.");
    });
}
