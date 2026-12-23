import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { ArrowLeft, Check, ChevronDown, ChevronUp, CircleCheck, Ellipsis, MoreHorizontal, RotateCcw, X } from "lucide-react";
import type { CommentMessage, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { Button, Dot, Popover, Pressable } from "../design";
import { relTime } from "../rel-time";
import { useUi } from "../runtime";
import { CommentAuthor } from "./comment-author";
import { CommentBody } from "./comment-body";
import { commentRequest } from "./comment-client";
import { CommentImages } from "./comment-images";
import { useLocale, useT } from "./locale";
import { commentAnchorLabel, commentAnchorSource } from "./presentation";
import { ReactionPicker, Reactions } from "./reactions";
import "./thread-view.css";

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
    commentRequest(path("/api/notifications"), undefined, { method: "POST", body: JSON.stringify({ id }) })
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
      ? <Pressable className="thread-passage" title={`${t("View location")} · ${commentAnchorSource(thread.anchor, t)}`} onClick={actions.locate}>{passage}</Pressable>
      : <p className="thread-passage">{passage}</p>}
    {elsewhere && number !== undefined && <div className="comment-original-version">
      {t("Written on version {n}", { n: number })}
      {actions.openOriginal && <Pressable onClick={actions.openOriginal}>{t("Open version {n}", { n: number })}</Pressable>}
    </div>}
    {notices}
    {answer && !resolved && <div className="comment-answer">
      <p><CircleCheck size={16} /><b>{answer.resultVersionNumber ? t("Answered in version {n}", { n: answer.resultVersionNumber }) : t("Answered in a linked version")}</b>
        {answer.resultAssociation?.actorKind === "agent" && <span>{t("Agent")}</span>}</p>
      <div>
        {actions.compare && <Button variant="secondary" size="xs" onClick={actions.compare}>{t("Before and after")}</Button>}
        {permissions.canResolve && <Button variant="primary" size="xs" {...once(actions.toggleResolved)}>{t("Looks good, resolve")}</Button>}
      </div>
    </div>}

    {messages.items.map(message => {
      const { content } = message, visible = content.state === "visible";
      const allowed = permissions.messages[message.id];
      if (editing?.messageId === message.id) return <div key={message.id} className="comment-message" data-message-id={message.id}>{editing.form}</div>;
      const react = (emoji: string, reacted: boolean) => actions.react(message, emoji, reacted);
      return <div key={message.id} className="comment-message" data-message-id={message.id} data-sight={message.id}>
        <CommentAuthor message={message} userId={userId} />
        {visible
          ? <p className="comment-body"><CommentBody body={content.body} format={content.format} mentions={content.mentions} query={query} /></p>
          : <p className="comment-deleted">{t("This comment was deleted.")}</p>}
        {visible && <CommentImages attachments={message.attachments} endpoint={endpoint} shareToken={shareToken} />}
        {visible && <Reactions reactions={message.reactions} canReact={permissions.canReply} busy={busy} onToggle={react} />}
        <div className="comment-message-tools">
          {visible && permissions.canReply && <ReactionPicker reactions={message.reactions} busy={busy} onToggle={react} />}
          {(allowed?.canEdit || allowed?.canDelete) && <details className="comment-message-menu">
            <summary aria-label={t("Message actions")}><MoreHorizontal size={16} /></summary>
            <div>
              {allowed.canEdit && <Pressable {...once(() => actions.edit(message))}>{t("Edit")}</Pressable>}
              {allowed.canDelete && <Pressable {...once(() => actions.remove(message))}>{t("Delete")}</Pressable>}
            </div>
          </details>}
        </div>
      </div>;
    })}
    {messages.nextCursor && <Pressable className="comment-text-button" {...once(actions.moreReplies)}>
      {t("Load more replies")}{unreadReplies && <Dot label={t("Unread")} />}
    </Pressable>}

    {resolved && <p className="comment-resolved">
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
  return <header className="thread-header">
    {onBack && <Button variant="ghost" size="sm" iconOnly aria-label={t("All comments")} onClick={onBack}><ArrowLeft /></Button>}
    <Button variant="ghost" size="sm" iconOnly aria-label={t("Previous comment")} title={`${t("Previous comment")} (P)`} disabled={at < 1} onClick={() => onStep(-1)}><ChevronUp /></Button>
    <Button variant="ghost" size="sm" iconOnly aria-label={t("Next comment")} title={`${t("Next comment")} (N)`} disabled={at < 0 || at >= count - 1} onClick={() => onStep(1)}><ChevronDown /></Button>
    <span className="thread-count">{at >= 0 && t("{n} of {count}", { n: at + 1, count })}</span>
    {(resolved ? permissions.canReopen : permissions.canResolve) && <Button variant="ghost" size="sm" aria-disabled={busy || undefined}
      title={resolved ? undefined : `${t("Resolve and open the next comment")} (E)`} onClick={() => { if (!busy) onToggleResolved(); }}>
      {resolved ? <RotateCcw /> : <Check />}{t(resolved ? "Reopen" : "Resolve")}
    </Button>}
    <Popover label={t("Comment options")} align="end" trigger={<Button variant="ghost" size="sm" iconOnly className="thread-options" aria-label={t("Comment options")}><Ellipsis /></Button>}>
      <div className="comment-workspace thread-menu"><p>{source}</p>{menu}</div>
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
  return <div ref={box} className="comment-delete-confirm" role="alertdialog" aria-labelledby="comment-delete-question"
    onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancel(); } }}>
    <p id="comment-delete-question">{t("Delete this comment? Replies will be kept.")}</p>
    <Pressable aria-disabled={busy || undefined} onClick={() => { if (!busy) onDelete(); }}>{t("Delete")}</Pressable>
    <Pressable onClick={cancel}>{t("Cancel")}</Pressable>
  </div>;
}
