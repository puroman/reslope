/** `reslope comments add`, `reply`, `edit`, `delete`, `resolve`, `reopen` and `react`: taking part in a discussion under one's own name. */
import { randomUUID } from "node:crypto";
import { type Command, InvalidArgumentError } from "commander";
import { z } from "zod";
import { when } from "./admin-shared.js";
import { safeRelativePath } from "./archive.js";
import type { Session } from "./cli.js";
import type { CommentMention, CommentMessage, CommentThread, ReslopeClient } from "./client.js";
import { t } from "./i18n.js";
import { tools } from "./library.js";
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

/** The mentions that the new text still has, at their new places. The server drops every mention that is not sent again. */
function keepMentions(text: string, mentions: CommentMention[]) {
  const kept: CommentMention[] = [];
  // Longer names first, so that "@Ann" does not take the place of "@Ann Lee".
  for (const mention of [...mentions].sort((a, b) => b.label.length - a.label.length)) {
    const name = "@" + mention.label;
    for (let start = text.indexOf(name); start >= 0; start = text.indexOf(name, start + 1)) {
      const end = start + name.length;
      if (/^[\p{L}\p{N}_]/u.test(text.slice(end)) || kept.some(other => start < other.end && end > other.start)) continue;
      kept.push({ ...mention, start, end });
      break;
    }
  }
  return kept;
}

/** What a list shows of a message. */
function summary({ id, authorUserId, authorDisplayName, createdAt, content, attachments = [] }: CommentMessage) {
  const line = content.state === "visible" ? content.body.split("\n").find(line => line.trim())?.trim() ?? "" : "";
  return { id, author: authorDisplayName || authorUserId, createdAt, firstLine: line.length > 200 ? line.slice(0, 200) + "…" : line, images: attachments.length };
}

export function commentWriting(session: Session) {
  const { program, client, emit, io, next, context, confirmation } = session, { say, save, look, settle } = tools(session);
  const group = program.commands.find(command => command.name() === "comments")!;
  const reading = (slug: string, thread: string) => next("comments read", slug, thread);

  const refuse = (message: string, cause?: unknown) => new CliError(t(message) + " " + t("Comments may also be off or limited here, an administrator may have taken the artifact down, or this sign-in may only read."),
    EXIT.failed, { cause, denied: true, ...!cause && { code: "forbidden" } });
  /** A comment carries the name of a person, and the operator token has none. */
  async function open(...ids: string[]) {
    distinct(ids, t("An identifier"));
    const c = client(), { user, operator } = await c.me();
    if (!user && operator) usage("The operator token has no name, so it cannot take part in a discussion. Sign in as a person with reslope login");
    return c;
  }
  async function words(text: string) {
    const body = text === "-" ? await io.stdin() : text, { length } = body.trim();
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
      if (!page.nextCursor) throw new CliError(t("This thread has no message with the ID {id}.", { id }), EXIT.failed, { code: "not_found", next: reading(slug, thread) });
      const more = await c.readComment<CommentThread["messages"] & { permissions: typeof rights }>(slug, thread, page.nextCursor, 100);
      [page, rights] = [more, more.permissions];
    }
  }
  /** Sends a new comment. The client repeats it with the same ID, so the server writes it once. */
  async function write<T extends object>(send: (clientRequestId: string) => Promise<T>, need: (keyof T)[], command: string, id: string = randomUUID()) {
    const doubt = () => t("The server did not confirm the comment, so it may have been written. Look before you repeat it: {command}\nWith --request-id {id}, the same command never writes a second one.", { command, id });
    return save(() => send(id), { need, next: command, doubt }).catch(error => {
      const status = answer(error)?.status;
      if (error instanceof CliError) throw error;
      if (status === 409) throw new CliError(t("This request ID was used before, for another text, file or version. Look what was written then: {command}", { command }), EXIT.changed, { cause: error, next: command });
      throw status === 403 ? refuse("The server does not let you comment here.", error) : error;
    });
  }

  const text = t("the text, or - to read it from standard input"), named = t("It appears under the name of the signed-in person.");
  const limits = t("The text is plain: markup is shown as it is typed, and an @name mentions nobody. It has at most 10,000 characters.");
  const inThread = (name: string, description: string) => group.command(name).description(t(description)).argument("<slug>").argument("<thread-id>", t("thread ID from comments list"));
  const onMessage = (name: string, description: string) => inThread(name, description).argument("<message-id>", t("message ID from comments read"));
  const repeatable = (command: Command) => command.option("--request-id <uuid>", t("a UUID of your own: the same command with the same ID never writes a second comment"), parseRequestId);

  repeatable(group.command("add").description(t("Start a thread about the whole artifact, on its current version")).argument("<slug>").argument("<text>", text))
    .option("--file <path>", t("the page of a folder it is about (default: the first page)"))
    .option("--share-id <id>", t("write in the separate discussion of this link; you need to manage the links, or to pass its --share-token"))
    .addHelpText("after", [named, limits, t("Reslope tells nobody about a new thread. People see it when they look at the comments.")].join(" "))
    .action(async (slug: string, given: string, { file, shareId, requestId }: { file?: string; shareId?: string; requestId?: string }) => {
      const body = await words(given), c = await open(slug, ...shareId === undefined ? [] : [shareId]), { discussion, version } = await c.discussion(slug);
      if (!discussion?.siteId || !version?.id) throw new CliError("Nothing was written. The server did not say where the comments of this artifact are.", EXIT.failed, { code: "not_supported" });
      let filePath = discussion.filePath, versionId = version.id, entry: { kind: "main" } | { kind: "share"; shareId: string } = { kind: "main" };
      if (file !== undefined) try { filePath = safeRelativePath(file, discussion.packagePaths); } catch (error) { usage((error as Error).message); }
      if (context().shareToken) ({ versionId, entry } = (await c.listComments(slug, { shareId, limit: 1 })).scope as { versionId: string; entry: typeof entry });
      else if (shareId !== undefined) {
        const link = (await c.listShares(slug)).shares.find(row => row.id === shareId);
        if (!link) throw new CliError(t("This artifact has no separate link with the ID {id}.", { id: shareId }), EXIT.failed, { code: "not_found", next: next("access links list", slug) });
        [versionId, entry] = [link.versionId ?? versionId, { kind: "share", shareId }];
      }
      const scope = { siteId: discussion.siteId, versionId, entry }, anchor = { kind: "document", schemaVersion: 1, filePath };
      const listing = entry.kind === "main" || context().shareToken ? next("comments list", slug) : next(`comments list --aggregate --version-id=${versionId} --share-id=${entry.shareId}`, slug);
      const { thread, messages } = await write(clientRequestId => c.addComment(slug, { scope, clientRequestId, anchor, body }), ["thread", "messages"], listing, requestId).catch(error => {
        // The artifact was there just now, so it is the discussion that this person cannot open.
        throw !(error instanceof CliError) && answer(error)?.status === 404 ? refuse("The server does not let you comment here.", error) : error;
      });
      emit({ slug, threadId: thread.id, messageId: messages.items[0]?.id, versionId, file: filePath, shareId: entry.kind === "share" ? entry.shareId : null },
        () => say([t("Comment written about {file}. Thread: {thread}", { file: filePath, thread: thread.id })]));
    });

  repeatable(inThread("reply", "Answer in a thread").argument("<text>", text))
    .addHelpText("after", [named, limits, t("Everybody who follows the thread gets a notification in Reslope, except you. Whoever writes in a thread follows it, unless they chose not to. A resolved thread stays resolved.")].join(" "))
    .action(async (slug: string, thread: string, given: string, { requestId }: { requestId?: string }) => {
      const body = await words(given), c = await open(slug, thread);
      const { id } = await write(clientRequestId => c.replyComment(slug, thread, { clientRequestId, body }), ["id"], reading(slug, thread), requestId);
      emit({ slug, threadId: thread, messageId: id }, () => say([t("Answer written. Message: {id}", { id })]));
    });

  onMessage("edit", "Replace the text of your own message. Its images stay").argument("<text>", text)
    .addHelpText("after", t("A mention stays if the new text still has the @name; the command names those that went. Nobody gets a notification about the change. If the message changed meanwhile, nothing is saved (exit code 4). The text has at most 10,000 characters."))
    .action(async (slug: string, thread: string, id: string, given: string) => {
      const body = await words(given), c = await open(slug, thread, id), { message: { content, revision }, rights } = await find(c, slug, thread, id), place = { slug, threadId: thread, messageId: id };
      if (content.state === "deleted") throw new CliError("This message was deleted, so it has no text to change.", EXIT.failed, { code: "deleted" });
      if (!rights?.canEdit) throw refuse("The server does not let you change this message. Only its author may.");
      if (content.body === body.trim()) return emit({ ...place, changed: false }, () => say([t("Nothing changed: the message has this text already.")]));
      const before = content.mentions ?? [], mentions = keepMentions(body.trim(), before), gone = [...new Set(before.map(row => row.userId))].filter(user => !mentions.some(row => row.userId === user));
      const mentionsRemoved = gone.map(user => before.find(row => row.userId === user)!.label);
      await settle(() => c.editComment(slug, thread, id, { expectedRevision: revision, body, mentions, bodyFormat: content.format }), ["id", "content"], reading(slug, thread), "Nothing was saved. The message changed meanwhile, so read it again.");
      emit({ ...place, changed: true, mentionsRemoved }, () => say([t("Message changed."), ...gone.length ? [t("Not mentioned any more: {names}", { names: mentionsRemoved.join(", ") })] : []]));
    });

  onMessage("delete", "Delete a message: your own, or any if you edit or run the artifact")
    .option("--dry-run", t("show what would be deleted, and delete nothing")).option("--yes", t("do it without asking"))
    .addHelpText("after", t("It shows the message first. Without --yes it asks in a terminal, and stops with exit code 2 elsewhere and with --json. The thread and its answers stay, also when its first message goes."))
    .action(async (slug: string, thread: string, id: string, { dryRun, yes }: { dryRun?: true; yes?: true }) => {
      const confirm = confirmation(yes ?? dryRun), c = await open(slug, thread, id), { message, rights } = await find(c, slug, thread, id), row = summary(message), place = { slug, threadId: thread, message: row };
      if (message.content.state === "deleted") return emit({ ...place, changed: false }, () => say([t("Nothing changed: the message was deleted already.")]));
      if (!rights?.canDelete) throw refuse("The server does not let you delete this message. Its author may, and whoever edits or runs the artifact.");
      const shown = [t("{author}, {date}: {text}", { author: row.author, date: when(row.createdAt), text: row.firstLine || t("(only an image)") }), ...row.images ? [t("Images: {n}", { n: row.images })] : []];
      const effects = [t("Its text, images and mentions go, and you cannot bring them back."), t("In its place people see that a comment was deleted, with the name of its author and the date."),
        ...message.isRoot ? [t("It is the first message. The thread and its answers stay, but the passage and the place in the page that it was about go too.")] : []];
      const report = (head: string) => emit({ ...place, changed: true, effects, dryRun }, () => say([t(head), ...[...shown, ...effects].map(line => "  " + line)]));
      if (dryRun) return report("Nothing was sent. This would be deleted:");
      await confirm([t("Delete this message?"), ...shown, ...effects]);
      await settle(() => c.deleteComment(slug, thread, id, message.revision), ["id", "content"], reading(slug, thread), "Nothing was deleted. The message changed meanwhile, so read it again.");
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
          await settle(() => c.setCommentStatus(slug, id, { status, expectedRevision: revision }), ["id", "resolution"], reading(slug, id), "Nothing was changed. The thread changed meanwhile, so read it again.");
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
      if (failures.length) throw new CliError(t("Threads that failed: {n} of {total}.", { n: failures.length, total: ids.length }), failures.length < ids.length ? EXIT.partly : describe(failures[0]).exit, { cause: failures[0], next: next("comments list", slug) });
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
      });
      report(true, remove ? "Took back your {emoji}." : "Reacted with {emoji}.");
    });
}
