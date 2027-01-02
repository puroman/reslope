/** `reslope notifications`: who mentioned me or answered in a discussion that I follow. With the everyday sign-in. */
import { InvalidArgumentError } from "commander";
import { when } from "./admin-shared.js";
import { quote, range, reads } from "./arguments.js";
import type { Session } from "./cli.js";
import type { Notification, ReslopeClient } from "./client.js";
import { oneLine, t } from "./i18n.js";
import { tools } from "./library.js";
import { CliError, EXIT, usage } from "./outcome.js";
import { distinct } from "./sign-ins.js";

interface Cursor { time: number; id: string }
function parseCursor(value: string): Cursor {
  const [, time, id] = /^(\d{1,15}):(\S{1,200})$/.exec(value) ?? [];
  if (id) return { time: Number(time), id };
  throw new InvalidArgumentError(t("cursor must be the nextCursor of a page"));
}
function view(row: Notification) {
  const { id, createdAt, readAt, available } = row;
  if (!available) return { id, createdAt, readAt, available, ...(row.notice && { notice: row.notice }) };
  const { mentioned, author, agent, excerpt, siteTitle: title, versionNumber: version, shared, shareLabel: link, threadId, messageId, artifact } = row;
  return { id, createdAt, readAt, available, mentioned, author, agent, excerpt, title, version, shared, link, threadId, messageId, ...(artifact && { slug: artifact.slug, versionId: artifact.versionId }) };
}
function text(row: Notification) {
  const what = !row.available ? [row.notice ?? t("the discussion cannot be opened any more")] : [
    t(row.mentioned ? "{author} mentioned you in \"{title}\", v{n}" : "{author} replied in \"{title}\", v{n}", { author: (row.author ?? t("Somebody")) + (row.agent ? " " + t("(through an agent)") : ""), title: row.siteTitle, n: row.versionNumber }),
    row.excerpt || t("(only an image)")];
  return [row.id, when(row.createdAt), t(row.readAt === null ? "unread" : "read"), ...what].map(oneLine).join("\t");
}

export function notifying(session: Session) {
  const { program, client, emit, io, json, next } = session, { say, save, look, inTurn, changed, line } = tools(session);
  async function open(feature = "token-notifications") {
    const c = client();
    if ((await c.features()).includes(feature)) return c;
    throw new CliError(t("{base} shows notifications only in the browser: its version is too old.", { base: c.baseUrl }), EXIT.failed, { code: "not_supported" });
  }
  /** Page after page, until there are enough. */
  async function read(c: ReslopeClient, enough: (rows: Notification[]) => boolean, unread?: true, from?: Cursor) {
    const rows: Notification[] = [];
    let cursor: Cursor | null | undefined = from;
    do {
      const page = await c.notifications({ unread: unread && 1, before: cursor?.time, id: cursor?.id });
      rows.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor && !enough(rows));
    return { rows, more: !!cursor };
  }

  const group = program.command("notifications").description(t("Mentions of me, and replies in discussions that I follow"));
  reads(group.command("list")).description(t("Show my notifications, newest first")).option("--unread", t("only those I have not read"))
    .option("--limit <n>", t("how many, 1 to 200 (default: 30)"), range(200, "limit must be an integer from 1 to 200"))
    .option("--cursor <cursor>", t("continue after a page, with its nextCursor"), parseCursor)
    .addHelpText("after", t("Listing marks nothing as read."))
    .action(async ({ unread, limit = 30, cursor }: { unread?: true; limit?: number; cursor?: Cursor }) => {
      const { rows, more } = await read(await open(), rows => rows.length >= limit, unread, cursor), shown = rows.slice(0, limit), last = shown.at(-1);
      const nextCursor = last && (more || rows.length > limit) ? last.createdAt + ":" + last.id : null;
      emit({ notifications: shown.map(view), nextCursor }, () => shown.length ? shown.forEach(row => io.out(text(row))) : say([t(unread ? "No unread notifications." : "No notifications.")]));
      if (nextCursor) io.err(oneLine(t("Next page: {command}", { command: next(["notifications list", ...unread ? ["--unread"] : [], "--limit " + limit, "--cursor " + quote(nextCursor), ...json() ? ["--json"] : []].join(" ")) })));
    });
  reads(group.command("show")).description(t("Show the artifact, version and discussion that a notification leads to")).argument("<id>", t("ID from notifications list"))
    .addHelpText("after", t("Showing it does not mark it as read."))
    .action(async (id: string) => {
      const [name] = distinct([id], t("A notification ID"));
      const { slug, title, scope: { versionId, entry }, filePath, threadId, messageId } = await (await open("token-notification-target")).notificationTarget(name);
      const shareId = entry.kind === "share" ? entry.shareId : null;
      emit({ id: name, slug, title, versionId, shareId, filePath, threadId, messageId }, () => say([
        `${title} (${slug})`, t("Version: {id}", { id: versionId }), ...shareId ? [t("Separate link: {id}", { id: shareId })] : [], t("File: {path}", { path: filePath }),
        t("Thread: {id}", { id: threadId }), t("Message: {id}", { id: messageId })]));
    });
  group.command("mark-read").description(t("Mark notifications as read")).argument("[id...]", t("IDs from notifications list")).option("--all", t("all up to the newest one there is now"))
    .action(async (names: string[], { all }: { all?: true }) => {
      if (!!all === names.length > 0) usage("Name notifications, or use --all");
      const ids = distinct(names, t("A notification ID")), c = await open(), command = next("notifications list --unread");
      if (all) {
        // One that arrives from now on stays unread.
        const through = (await c.notifications()).items[0]?.createdAt ?? null;
        if (through !== null) await save(() => c.markRead({ through }), { need: ["ok"], ...look(command) });
        return emit({ through, changed: through !== null }, () => say([through === null ? t("No notifications.") : t("Marked as read: all up to {date}", { date: when(through) })]));
      }
      // The server confirms any ID, so they are looked up first.
      const { rows } = await read(c, rows => ids.every(id => rows.some(row => row.id === id))), missing = ids.filter(id => !rows.some(row => row.id === id));
      if (missing.length) throw new CliError(t("Nothing was marked. Not among your notifications: {ids}", { ids: missing.join(", ") }), EXIT.failed, { code: "not_found", next: next("notifications list") });
      const alreadyRead = ids.filter(id => rows.find(row => row.id === id)!.readAt !== null);
      const result = await inTurn(ids.filter(id => !alreadyRead.includes(id)), id => c.markRead({ id }), "ok", () => command), { done, unclear, left, failure } = result;
      emit({ marked: done, alreadyRead, unclear, notMarked: left, changed: changed(result) }, () => say([...line("Marked as read: {slugs}", done), ...line("Was read already: {slugs}", alreadyRead),
        ...line("May be marked: {slugs}", unclear), ...line("Not marked: {slugs}", left)]));
      if (failure) throw failure;
    });
}
