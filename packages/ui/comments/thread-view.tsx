import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { Check, MapPin, MoreHorizontal } from "lucide-react";
import type { CommentMessage, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { Button, Dot, Pressable } from "../design";
import { useUi } from "../runtime";
import { CommentAuthor } from "./comment-author";
import { CommentBody } from "./comment-body";
import { commentRequest } from "./comment-client";
import { CommentImages } from "./comment-images";
import FollowDiscussion from "./follow-discussion";
import { useLocale, useT } from "./locale";
import { commentAnchorLabel, commentAnchorSource } from "./presentation";
import { Reactions } from "./reactions";
import "./thread-view.css";

export interface ThreadActions {
  reply(): void;
  edit(message: CommentMessage): void;
  remove(message: CommentMessage): void;
  toggleEnded(): void;
  moreReplies(): void;
  react(message: CommentMessage, emoji: string, reacted: boolean): void;
  /** Shows the commented place, opening the version it belongs to. */
  locate?(): void;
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

export function ThreadView({ detail, unreadReplies, source, compact, historical, userId, busy, endpoint, shareToken, query, actions, menu, notification }: {
  detail: CommentThreadDetail; unreadReplies?: boolean; source: string;
  /** Only the conversation; replying happens in the box under the artifact. */
  compact?: boolean;
  /** The artifact on screen is another version than the one discussed. */
  historical?: boolean;
  userId?: string; busy: boolean; endpoint: string; shareToken?: string; query?: string;
  actions: ThreadActions; menu?: ReactNode; notification?: OpenedNotification;
}) {
  const t = useT(), locale = useLocale();
  const { thread, messages, permissions } = detail;
  useOpenedNotification(detail, busy, actions.moreReplies, notification);
  const passage = commentAnchorLabel(thread.anchor, thread.context.excerpt, t);
  const showPlace = historical ? undefined : actions.locate;
  const number = detail.originalVersion?.number;
  const ended = thread.resolution.status === "resolved" ? thread.resolution : null;
  const once = (run: () => void) => ({ "aria-disabled": busy || undefined, onClick: () => { if (!busy) run(); } });

  return <article className="comment-conversation comment-thread" onKeyDown={closeMenuOnEscape}>
    {number !== undefined && (compact || historical) && <div className="comment-original-version">
      {historical && actions.locate
        ? <Pressable onClick={actions.locate}>{t("Open version {n}", { n: number })}</Pressable> : t("Version {n}", { n: number })}
    </div>}
    {compact ? thread.anchor.kind !== "document" && (showPlace
      ? <Pressable className="thread-passage" title={t("View location")} onClick={showPlace}>{passage}</Pressable>
      : <p className="thread-passage">{passage}</p>)
      : <div className="comment-conversation-toolbar">
        <span>{source}</span>
        {userId && <FollowDiscussion key={thread.id} endpoint={`${endpoint}/${thread.id}`} shareToken={shareToken} />}
        <details className="comment-overflow">
          <summary aria-label={t("Discussion actions")}><MoreHorizontal size={16} /></summary>
          <div>{menu}</div>
        </details>
      </div>}

    {messages.items.map(message => {
      const { content } = message, visible = content.state === "visible";
      const allowed = permissions.messages[message.id];
      return <div key={message.id} className="comment-message" data-message-id={message.id} data-sight={message.id}>
        <CommentAuthor message={message} userId={compact ? undefined : userId} />
        {visible
          ? <p className="comment-body"><CommentBody body={content.body} format={content.format} mentions={content.mentions} query={query} /></p>
          : <p className="comment-deleted">{t("This comment was deleted.")}</p>}
        {visible && <CommentImages attachments={message.attachments} endpoint={endpoint} shareToken={shareToken} />}
        {!compact && <>
          {visible && <Reactions reactions={message.reactions} canReact={permissions.canReply} busy={busy}
            onToggle={(emoji, reacted) => actions.react(message, emoji, reacted)} />}
          {message.isRoot && (showPlace
            ? <Pressable className="comment-location" title={`${t("View location")} · ${commentAnchorSource(thread.anchor, t)}`} onClick={showPlace}>
              <MapPin size={14} /><span>{passage}<small>{commentAnchorSource(thread.anchor, t)}</small></span>
            </Pressable>
            : <p className="comment-location">{passage}</p>)}
          {(allowed?.canEdit || allowed?.canDelete) && <details className="comment-message-menu">
            <summary aria-label={t("Message actions")}><MoreHorizontal size={16} /></summary>
            {allowed.canEdit && <Pressable {...once(() => actions.edit(message))}>{t("Edit")}</Pressable>}
            {allowed.canDelete && <Pressable {...once(() => actions.remove(message))}>{t("Delete")}</Pressable>}
          </details>}
        </>}
      </div>;
    })}
    {messages.nextCursor && <Pressable className="comment-text-button" {...once(actions.moreReplies)}>
      {t("Load more replies")}{unreadReplies && <Dot label={t("Unread")} />}
    </Pressable>}

    {ended && <p className="comment-resolved">
      <Check size={14} />{t("Discussion ended by {name}", { name: ended.resolvedByDisplayName || t("Participant") })}
      {" · "}{new Date(ended.resolvedAt).toLocaleString(locale)}
    </p>}
    <div className="comment-thread-actions">
      {!compact && permissions.canReply && <Button size="sm" {...once(actions.reply)}>{t("Reply")}</Button>}
      {(ended ? permissions.canReopen : permissions.canResolve) && <Button variant="ghost" size="sm" {...once(actions.toggleEnded)}>
        {!compact && <Check size={14} />}{t(ended ? "Reopen discussion" : compact ? "Resolve thread" : "End discussion")}
      </Button>}
    </div>
  </article>;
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
