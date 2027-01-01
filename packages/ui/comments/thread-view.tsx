import { useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { ArrowLeft, Check, ChevronDown, ChevronUp, CircleCheck, Ellipsis, MoreHorizontal, PanelRight, RotateCcw, X } from "lucide-react";
import type { CommentMessage, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { cn } from "../cn";
import { Button, Dot, Menu, MenuItem, Popover, Pressable } from "../design";
import { useNextRow } from "../next-row";
import { useUi } from "../runtime";
import { besideAvatar, bodyText, inlineLink, messageTool, quietText, touchRow } from "./classes";
import { CommentAuthor } from "./comment-author";
import { CommentBody } from "./comment-body";
import { commentRequest } from "./comment-client";
import { CommentImages } from "./comment-images";
import { useLocale, useT } from "./locale";
import { commentAnchorLabel, commentAnchorSource, editedAfterReply, timeAgo } from "./presentation";
import { ReactionPicker, Reactions } from "./reactions";

const passageClass = cn("thread-passage m-0 block max-w-full border-l-2 border-ring px-2 text-left text-(--color-text-secondary) max-sm:text-note sm:text-xs/4");
/* They show with the pointer or the keyboard on them, and stay while one of their menus is open. */
const toolsClass = cn("absolute top-0 right-0 flex rounded-lg bg-(--glass-strong) pointer-coarse:gap-3",
  "[@media(hover:hover)]:[&:not(:hover>*,:focus-within,:has([open],[aria-expanded=true]))]:opacity-0");
const messageClass = "comment-message relative mt-3 wrap-anywhere";

export interface ThreadActions {
  edit(message: CommentMessage): void;
  remove(message: CommentMessage): void;
  /** Resolves the comment, or reopens it. */
  toggleResolved(): void;
  moreReplies(): void;
  react(message: CommentMessage, emoji: string, reacted: boolean): void;
  /** Shows the commented place. */
  locate?(): void;
  /** Opens the version the comment was written on. */
  openOriginal?(): void;
  /** Shows the page before and after the answer. */
  compare?(): void;
}
export type OpenedNotification = { notificationId: string; messageId: string };

/** Scrolls to the reply a notification is about, loading replies until it appears, and marks the notification read. */
function useOpenedNotification({ messages }: CommentThreadDetail, busy: boolean, moreReplies: () => void, opened?: OpenedNotification) {
  const { path } = useUi();
  const settled = useRef<string>(undefined);
  useEffect(() => {
    const link = new URLSearchParams(window.location.search);
    const messageId = opened?.messageId ?? link.get("message"), id = opened?.notificationId ?? link.get("notification");
    if (!messageId || !id || settled.current === id) return;
    const message = messages.items.find(item => item.id === messageId);
    if (!message) { if (messages.nextCursor && !busy) moreReplies(); return; }
    document.querySelector(`[data-message-id="${CSS.escape(messageId)}"]`)?.scrollIntoView({ block: "center", behavior: "instant" });
    if (message.content.state === "deleted") return;
    settled.current = id;
    commentRequest(path("/api/v1/notifications"), undefined, { method: "POST", body: JSON.stringify({ id }) })
      .then(() => window.dispatchEvent(new Event("reslope:notifications-read")), () => { settled.current = undefined; });
  }, [path, messages, busy, moreReplies, opened]);
}

/** The conversation of one comment. */
export function ThreadView({ detail, unreadReplies, elsewhere, userId, busy, endpoint, shareToken, query, actions, notification, editing, notices }: {
  detail: CommentThreadDetail; unreadReplies?: boolean;
  /** The comment was written on another version than the one on screen. */
  elsewhere?: boolean;
  userId?: string; busy: boolean; endpoint: string; shareToken?: string; query?: string;
  actions: ThreadActions; notification?: OpenedNotification;
  /** The form that takes the place of the message being edited. */
  editing?: { messageId: string; form: ReactNode };
  /** What the page says about the place. */
  notices?: ReactNode;
}) {
  const t = useT(), locale = useLocale();
  const { thread, messages, permissions } = detail;
  useOpenedNotification(detail, busy, actions.moreReplies, notification);
  const passage = commentAnchorLabel(thread.anchor, thread.context.excerpt, t, 120);
  const number = detail.originalVersion?.number;
  const resolved = thread.resolution.status === "resolved" ? thread.resolution : null;
  const answer = thread.resultVersionId ? thread : null;
  const answered = thread.resultVersionNumber ? t("Answered in version {n}", { n: thread.resultVersionNumber }) : t("Answered in a linked version");
  const once = (run: (event: MouseEvent<HTMLElement>) => void) => ({ "aria-disabled": busy || undefined, onClick: (event: MouseEvent<HTMLElement>) => { if (!busy) run(event); } });
  const remember = useNextRow(".comment-conversation", "[data-message-id]", busy);

  return <article className="comment-conversation comment-thread">
    {thread.anchor.kind !== "document" && thread.anchor.kind !== "pdf" && actions.locate
      ? <Pressable className={cn(passageClass, "pointer-coarse:py-1")} title={`${t("View location")} · ${commentAnchorSource(thread.anchor, t)}`} onClick={actions.locate}>
        {/* The button itself must not cut off its touch area. */}
        <span className="block truncate">{passage}</span></Pressable>
      : <p className={cn(passageClass, "truncate")}>{passage}</p>}
    {elsewhere && number !== undefined && <div className={cn("comment-original-version mt-1.5", quietText)}>
      {t("Written on version {n}", { n: number })}
      {actions.openOriginal && <Pressable className={inlineLink} onClick={actions.openOriginal}>{t("Open version {n}", { n: number })}</Pressable>}
    </div>}
    {notices}
    {answer && !resolved && <div className="mt-3 grid gap-2 rounded-box bg-(--color-success-subtle) px-3 py-2">
      <p className="m-0 flex items-center gap-1.5 text-(--color-text-secondary)"><CircleCheck size={16} className="flex-none text-success" /><b className="font-medium text-success">{answered}</b>
        {answer.resultAssociation?.actorKind === "agent" && <span>{t("Agent")}</span>}</p>
      <div className="flex flex-wrap gap-2">
        {actions.compare && <Button variant="secondary" size="xs" onClick={actions.compare}>{t("Before and after")}</Button>}
        {permissions.canResolve && <Button variant="primary" size="xs" {...once(actions.toggleResolved)}>{t("Looks good, resolve")}</Button>}
      </div>
    </div>}

    {messages.items.map(message => {
      const { content } = message, visible = content.state === "visible";
      const allowed = permissions.messages[message.id];
      if (editing?.messageId === message.id) return <div key={message.id} className={messageClass} data-message-id={message.id}>{editing.form}</div>;
      const react = (emoji: string, reacted: boolean) => actions.react(message, emoji, reacted);
      return <div key={message.id} className={messageClass} tabIndex={-1} data-message-id={message.id} data-sight={message.id}>
        <CommentAuthor message={message} userId={userId} />
        {visible
          ? <p className={cn("comment-body my-0 wrap-anywhere whitespace-pre-wrap", besideAvatar, bodyText)}><CommentBody body={content.body} format={content.format} mentions={content.mentions} query={query} /></p>
          : <p className={cn("comment-deleted my-1 text-muted-foreground", besideAvatar)}>{t("This comment was deleted.")}</p>}
        {visible && editedAfterReply(message, messages.items) && <p className={cn("comment-edited-later my-0", besideAvatar, quietText)}>{t("Edited after a reply")}</p>}
        {visible && <CommentImages attachments={message.attachments} endpoint={endpoint} shareToken={shareToken} />}
        {visible && <Reactions reactions={message.reactions} canReact={permissions.canReply} busy={busy} onToggle={react} />}
        <div className={toolsClass}>
          {visible && permissions.canReply && <ReactionPicker reactions={message.reactions} busy={busy} onToggle={react} />}
          {(allowed?.canEdit || allowed?.canDelete) && <Menu align="end" trigger={<Pressable className={cn("comment-message-menu", messageTool)} aria-label={t("Message actions")}><MoreHorizontal size={16} /></Pressable>}>
            {allowed.canEdit && <MenuItem label={t("Edit")} disabled={busy} onClick={() => actions.edit(message)} />}
            {allowed.canDelete && <MenuItem label={t("Delete")} tone="danger" disabled={busy} onClick={() => actions.remove(message)} />}
          </Menu>}
        </div>
      </div>;
    })}
    {messages.nextCursor && <Button variant="ghost" size="xs" className={cn("comment-text-button mt-2", besideAvatar)} {...once(event => { remember(event); actions.moreReplies(); })}>
      {t("Load more replies")}{unreadReplies && <Dot label={t("Unread")} />}
    </Button>}

    {resolved && <p className={cn("comment-resolved mt-3 mb-1 flex flex-wrap items-center gap-1", quietText, "text-(--color-text-secondary)")}>
      <Check size={14} />{t("Resolved by {name}", { name: resolved.resolvedByDisplayName || t("Participant") })}
      {" · "}<time title={new Date(resolved.resolvedAt).toLocaleString(locale)}>{timeAgo(resolved.resolvedAt, t, locale, true)}</time>{answer && ` · ${answered}`}{answer?.resultAssociation?.actorKind === "agent" && ` · ${t("Agent")}`}
    </p>}
  </article>;
}

/** What stands above a conversation: where it is among the others, and what can be done with it. */
export function ThreadHeader({ detail, source, at, count, busy, menu, onStep, onBack, onToggleResolved, onOpenPanel, onClose }: {
  detail: CommentThreadDetail; source: string;
  /** Its place in the list, from 0, or -1 when the list does not hold it. */
  at: number; count: number;
  busy: boolean; menu: ReactNode;
  onStep: (by: 1 | -1) => void; onToggleResolved: () => void;
  /** Leads back to the list. Only a thread in the panel has it; one in a card can be closed or moved to the panel. */
  onBack?: () => void;
  onOpenPanel: () => void; onClose: () => void;
}) {
  const t = useT(), { permissions, thread } = detail;
  const resolved = thread.resolution.status === "resolved";
  return <header className={cn("@container flex flex-none items-center gap-0.5 border-b border-border p-1.5", touchRow, onBack && "comment-panel-header min-h-12 touch-none py-0 pe-(--panel-tools) in-data-[mode=float]:cursor-grab in-data-[mode=sheet]:min-h-10.5 in-data-[mode=sheet]:pt-0.5")}>
    {onBack && <Button variant="ghost" size="sm" iconOnly aria-label={t("All comments")} onClick={onBack}><ArrowLeft /></Button>}
    <Button variant="ghost" size="sm" iconOnly aria-label={t("Previous comment")} title={`${t("Previous comment")} (P)`} disabled={at < 1} onClick={() => onStep(-1)}><ChevronUp /></Button>
    <Button variant="ghost" size="sm" iconOnly aria-label={t("Next comment")} title={`${t("Next comment")} (N)`} disabled={at < 0 || at >= count - 1} onClick={() => onStep(1)}><ChevronDown /></Button>
    <span className={cn("thread-count min-w-0 flex-1 truncate px-1 whitespace-nowrap max-sm:invisible max-sm:w-0 max-sm:px-0 tabular-nums", quietText)}>{at >= 0 && t("{n} of {count}", { n: at + 1, count })}</span>
    {(resolved ? permissions.canReopen : permissions.canResolve) && <Button variant="ghost" size="sm" className="pointer-coarse:min-w-(--control-touch)" aria-disabled={busy || undefined}
      title={resolved ? t("Reopen") : `${t("Resolve and open the next comment")} (E)`} onClick={() => { if (!busy) onToggleResolved(); }}>
      {resolved ? <RotateCcw /> : <Check />}<span className="@max-[18rem]:sr-only">{t(resolved ? "Reopen" : "Resolve")}</span>
    </Button>}
    <Popover label={t("Comment options")} align="end" trigger={<Button variant="ghost" size="sm" iconOnly className="thread-options" aria-label={t("Comment options")}><Ellipsis /></Button>}>
      <div className={cn("comment-workspace thread-menu -m-1 grid w-65 gap-1 max-sm:w-76", bodyText)}><p className={cn("m-0 px-2 py-1", quietText)}>{source}</p>{menu}</div>
    </Popover>
    {!onBack && <>
      <Button variant="ghost" size="sm" iconOnly aria-label={t("Open in the panel")} title={t("Open in the panel")} onClick={onOpenPanel}><PanelRight /></Button>
      <Button variant="ghost" size="sm" iconOnly aria-label={t("Close comment")} onClick={onClose}><X /></Button>
    </>}
  </header>;
}

/** Asks before a comment is deleted. The keyboard moves here. */
export function DeleteConfirm({ busy, onDelete, onCancel }: { busy: boolean; onDelete: () => void; onCancel: () => void }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector<HTMLElement>("button:last-child")?.focus(); }, []);
  return <div ref={box} className={cn("comment-delete-confirm mt-3 flex flex-wrap items-center gap-2 rounded-box bg-accent p-3", bodyText)} role="alertdialog" aria-labelledby="comment-delete-question"
    onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onCancel(); } }}>
    <p id="comment-delete-question" className="m-0 basis-full">{t("Delete this comment? The replies stay.")}</p>
    <Button variant="danger" size="sm" aria-disabled={busy || undefined} onClick={() => { if (!busy) onDelete(); }}>{t("Delete")}</Button>
    <Button variant="ghost" size="sm" onClick={onCancel}>{t("Cancel")}</Button>
  </div>;
}
