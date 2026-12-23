import { useEffect, useRef } from "react";
import { ArrowUp, Crosshair, Ellipsis, X } from "lucide-react";
import { COMMENT_LIMITS } from "@reslope/contracts/discussions/contracts";
import { Button, Textarea } from "../design";
import type { Composer, ComposerState } from "./core/composer";
import { useT } from "./locale";
import { commentAnchorLabel } from "./presentation";
import "./quick-comment.css";

/** The one-line box under the page. It writes a reply while a discussion is open, and a new comment otherwise. */
export function QuickComment({ composer, writing, busy, waiting, replyTo, takesFocus, onStart, onSelect, onMore, onSend, onClose }: {
  composer: Composer; writing: ComposerState; busy: boolean;
  /** A draft may still come back into the box. */
  waiting: boolean;
  /** The author of the open discussion, or null for a new comment. */
  replyTo: { name?: string | null } | null;
  /** The box was opened by the reader's choice of a position or by Reply, not by a click into it. */
  takesFocus: boolean;
  onStart: () => void; onSelect?: () => void; onMore: () => void; onSend: () => void; onClose: () => void;
}) {
  const t = useT();
  const field = useRef<HTMLTextAreaElement>(null);
  const { target, text, sending } = writing;
  const anchor = target?.kind === "create" && target.anchor.kind !== "document" ? target.anchor : null;
  useEffect(() => { if (target && takesFocus && !sending) field.current?.focus(); }, [target, takesFocus, sending]);
  return <div className="quick-comment" data-writable>
    {anchor && <div className="quick-quote">
      <span>{commentAnchorLabel(anchor, "quote" in anchor ? anchor.quote?.exact : null, t)}</span>
      <Button variant="ghost" size="sm" iconOnly aria-label={t("Close composer")} onClick={onClose}><X /></Button>
    </div>}
    {onSelect && <Button variant="ghost" iconOnly aria-label={t("Select an element")} disabled={busy} onClick={onSelect}><Crosshair size={20} /></Button>}
    <Textarea className="quick-comment-input" rows={1} ref={field} value={text.body} disabled={sending || waiting} maxLength={COMMENT_LIMITS.body}
      aria-label={t(replyTo ? "Reply" : "Comment")}
      placeholder={replyTo?.name ? t("Reply to {name}…", { name: replyTo.name }) : t(replyTo ? "Reply…" : "Comment…")}
      onFocus={onStart} onChange={event => { onStart(); composer.type(event.target.value); }}
      onKeyDown={event => {
        if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.nativeEvent.isComposing) return;
        event.preventDefault();
        onSend();
      }} />
    <Button variant="ghost" iconOnly aria-label={t("More")} disabled={busy || waiting} onClick={onMore}><Ellipsis size={20} /></Button>
    <Button variant="primary" iconOnly className="quick-send" aria-label={t("Send")} disabled={busy || !target || !text.body.trim()} onClick={onSend}>
      <ArrowUp size={20} /></Button>
  </div>;
}
