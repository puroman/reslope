import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { ArrowLeft, Check, ChevronDown, ChevronUp, CircleCheck, Ellipsis, MoreHorizontal, RotateCcw, X } from "lucide-react";
import type { CommentMessage, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { cn } from "../cn";
import { Button, Dot, Popover, Pressable } from "../design";
import { overlaySurface } from "../design/overlay";
import { relTime } from "../rel-time";
import { useUi } from "../runtime";
import { besideAvatar, bodyText, inlineLink, messageTool, quietText } from "./classes";
import { CommentAuthor } from "./comment-author";
import { CommentBody } from "./comment-body";
import { commentRequest } from "./comment-client";
import { CommentImages } from "./comment-images";
import { useLocale, useT } from "./locale";
import { commentAnchorLabel, commentAnchorSource } from "./presentation";
import { ReactionPicker, Reactions } from "./reactions";

const passageClass = cn("thread-passage m-0 block max-w-full truncate border-l-2 border-ring px-2 text-left text-(--color-text-secondary) max-sm:text-[13px]/[18px] sm:text-xs/4");
/* They show with the pointer or the keyboard on them, and stay while one of their menus is open. */
const toolsClass = cn("absolute top-0 right-0 flex rounded-lg bg-card",
  "[@media(hover:hover)]:[&:not(:hover>*,:focus-within,:has([open],[aria-expanded=true]))]:opacity-0");
const messageClass = "comment-message relative mt-3 wrap-anywhere";
const messageMenuClass = cn("absolute top-full right-0 z-(--layer-raised) grid min-w-32 p-1", overlaySurface);
const messageMenuButton = "justify-start px-2 font-normal max-sm:min-h-11";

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

function closeMenuOnEscape(event: KeyboardEvent) {
  const menu = event.key === "Escape" && (event.target as Element).closest("details[open]");
  if (!menu) return;
  event.stopPropagation();
  menu.removeAttribute("open");
  menu.querySelector("summary")?.focus();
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
  const once = (run: () => void) => ({ "aria-disabled": busy || undefined, onClick: () => { if (!busy) run(); } });

  return <article className="comment-conversation comment-thread" onKeyDown={closeMenuOnEscape}>
    {thread.anchor.kind !== "document" && actions.locate
      ? <Pressable className={passageClass} title={`${t("View location")} · ${commentAnchorSource(thread.anchor, t)}`} onClick={actions.locate}>{passage}</Pressable>
      : <p className={passageClass}>{passage}</p>}
    {elsewhere && number !== undefined && <div className={cn("comment-original-version mt-1.5", quietText)}>
      {t("Written on version {n}", { n: number })}
      {actions.openOriginal && <Pressable className={inlineLink} onClick={actions.openOriginal}>{t("Open version {n}", { n: number })}</Pressable>}
    </div>}
    {notices}
    {answer && !resolved && <div className="mt-3 grid gap-2 rounded-[10px] bg-(--color-success-subtle) px-3 py-2">
      <p className="m-0 flex items-center gap-1.5 text-(--color-text-secondary)"><CircleCheck size={16} className="flex-none text-success" /><b className="font-medium text-success">{answer.resultVersionNumber ? t("Answered in version {n}", { n: answer.resultVersionNumber }) : t("Answered in a linked version")}</b>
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
      return <div key={message.id} className={messageClass} data-message-id={message.id} data-sight={message.id}>
        <CommentAuthor message={message} userId={userId} />
        {visible
          ? <p className={cn("comment-body my-0 wrap-anywhere whitespace-pre-wrap", besideAvatar, bodyText)}><CommentBody body={content.body} format={content.format} mentions={content.mentions} query={query} /></p>
          : <p className={cn("comment-deleted my-1 text-muted-foreground", besideAvatar)}>{t("This comment was deleted.")}</p>}
        {visible && <CommentImages attachments={message.attachments} endpoint={endpoint} shareToken={shareToken} />}
        {visible && <Reactions reactions={message.reactions} canReact={permissions.canReply} busy={busy} onToggle={react} />}
        <div className={toolsClass}>
          {visible && permissions.canReply && <ReactionPicker reactions={message.reactions} busy={busy} onToggle={react} />}
          {(allowed?.canEdit || allowed?.canDelete) && <details className="comment-message-menu relative">
            <summary className={cn("list-none [&::-webkit-details-marker]:hidden", messageTool)} aria-label={t("Message actions")}><MoreHorizontal size={16} /></summary>
            <div className={messageMenuClass}>
              {allowed.canEdit && <Button variant="ghost" size="sm" className={messageMenuButton} {...once(() => actions.edit(message))}>{t("Edit")}</Button>}
              {allowed.canDelete && <Button variant="ghost" size="sm" className={messageMenuButton} {...once(() => actions.remove(message))}>{t("Delete")}</Button>}
            </div>
          </details>}
        </div>
      </div>;
    })}
    {messages.nextCursor && <Button variant="ghost" size="xs" className={cn("comment-text-button mt-2", besideAvatar)} {...once(actions.moreReplies)}>
      {t("Load more replies")}{unreadReplies && <Dot label={t("Unread")} />}
    </Button>}

    {resolved && <p className={cn("comment-resolved mt-3 mb-1 flex flex-wrap items-center gap-1", quietText, "text-(--color-text-secondary)")}>
      <Check size={14} />{t("Resolved by {name}", { name: resolved.resolvedByDisplayName || t("Participant") })}
      {" · "}<time title={new Date(resolved.resolvedAt).toLocaleString(locale)}>{relTime(resolved.resolvedAt, t, locale)}</time>
    </p>}
  </article>;
}

/** What stands above a conversation: where it is among the others, and what can be done with it. */
export function ThreadHeader({ detail, source, at, count, busy, menu, onStep, onBack, onToggleResolved, onClose }: {
  detail: CommentThreadDetail; source: string;
  /** Its place in the list, from 0, or -1 when the list does not hold it. */
  at: number; count: number;
  busy: boolean; menu: ReactNode;
  onStep: (by: 1 | -1) => void; onBack?: () => void; onToggleResolved: () => void; onClose?: () => void;
}) {
  const t = useT(), { permissions, thread } = detail;
  const resolved = thread.resolution.status === "resolved";
  return <header className={cn("flex flex-none items-center gap-0.5 border-b border-border p-1.5", !onClose && "min-h-10 py-0 pe-18")}>
    {onBack && <Button variant="ghost" size="sm" iconOnly aria-label={t("All comments")} onClick={onBack}><ArrowLeft /></Button>}
    <Button variant="ghost" size="sm" iconOnly aria-label={t("Previous comment")} title={`${t("Previous comment")} (P)`} disabled={at < 1} onClick={() => onStep(-1)}><ChevronUp /></Button>
    <Button variant="ghost" size="sm" iconOnly aria-label={t("Next comment")} title={`${t("Next comment")} (N)`} disabled={at < 0 || at >= count - 1} onClick={() => onStep(1)}><ChevronDown /></Button>
    <span className={cn("thread-count flex-1 px-1 whitespace-nowrap max-sm:invisible max-sm:w-0 max-sm:px-0 tabular-nums", quietText)}>{at >= 0 && t("{n} of {count}", { n: at + 1, count })}</span>
    {(resolved ? permissions.canReopen : permissions.canResolve) && <Button variant="ghost" size="sm" aria-disabled={busy || undefined}
      title={resolved ? undefined : `${t("Resolve and open the next comment")} (E)`} onClick={() => { if (!busy) onToggleResolved(); }}>
      {resolved ? <RotateCcw /> : <Check />}{t(resolved ? "Reopen" : "Resolve")}
    </Button>}
    <Popover label={t("Comment options")} align="end" trigger={<Button variant="ghost" size="sm" iconOnly className="thread-options" aria-label={t("Comment options")}><Ellipsis /></Button>}>
      <div className={cn("comment-workspace thread-menu -m-1 grid w-65 gap-1", bodyText)}><p className={cn("m-0 px-2 py-1", quietText)}>{source}</p>{menu}</div>
    </Popover>
    {onClose && <Button variant="ghost" size="sm" iconOnly aria-label={t("Close comment")} onClick={onClose}><X /></Button>}
  </header>;
}

/** Asks before a comment is deleted. The keyboard moves here and returns to where it was. */
export function DeleteConfirm({ busy, onDelete, onCancel }: { busy: boolean; onDelete: () => void; onCancel: () => void }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const opener = useRef<Element>(null);
  useEffect(() => {
    opener.current ??= document.activeElement;
    box.current?.querySelector<HTMLElement>("button:last-child")?.focus();
  }, []);
  const cancel = () => { onCancel(); if (opener.current instanceof HTMLElement) opener.current.focus(); };
  return <div ref={box} className={cn("comment-delete-confirm mt-3 flex flex-wrap items-center gap-2 rounded-[10px] bg-accent p-3", bodyText)} role="alertdialog" aria-labelledby="comment-delete-question"
    onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancel(); } }}>
    <p id="comment-delete-question" className="m-0 basis-full">{t("Delete this comment? Replies will be kept.")}</p>
    <Button variant="danger" size="sm" aria-disabled={busy || undefined} onClick={() => { if (!busy) onDelete(); }}>{t("Delete")}</Button>
    <Button variant="ghost" size="sm" onClick={cancel}>{t("Cancel")}</Button>
  </div>;
}
