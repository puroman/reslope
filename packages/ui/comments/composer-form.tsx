import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { ArrowUp, Code, Eye, X } from "lucide-react";
import { COMMENT_LIMITS } from "@reslope/contracts/discussions/contracts";
import { Button, Pressable, Textarea } from "../design";
import { CommentBody } from "./comment-body";
import { scopeOf, type Composer, type ComposerState, type Target } from "./core/composer";
import { hasContent } from "./core/drafts";
import { ImageUploads } from "./image-uploads";
import { useT } from "./locale";
import { MentionPicker } from "./mention-picker";
import { commentAnchorLabel, commentAnchorSource } from "./presentation";
import "./composer-form.css";

const TALLEST = 240;

export interface ComposerFormProps {
  composer: Composer; writing: ComposerState; kind: Target["kind"];
  /** What this box writes, or null while the reader writes somewhere else or nowhere. */
  target: Target | null;
  busy: boolean;
  /** A draft may still come back into the box. */
  waiting?: boolean;
  endpoint: string; shareToken?: string; placeholder: string;
  /** What went wrong, under the text. */
  notices?: ReactNode; destination?: ReactNode;
  /** The reader starts to write here. */
  onStart?: () => void;
  onSend: () => void; onClose: () => void; onDiscard: () => void; onReposition?: () => void; onAcceptConflict: () => void;
}

/** The box to write a comment, a reply or an edit. It stands where the text will appear, and it is one line until it is used. */
export function ComposerForm({ composer, writing, kind, target, busy, waiting, endpoint, shareToken, placeholder, notices, destination, onStart, onSend, onClose, onDiscard, onReposition, onAcceptConflict }: ComposerFormProps) {
  const t = useT();
  const field = useRef<HTMLTextAreaElement>(null);
  const { text, sending, preview, uploading, conflict, saved } = writing;
  const body = target ? text.body : "", previewed = preview && target !== null;
  const locked = busy || uploading, written = target !== null && hasContent({ body, attachments: text.images });
  useEffect(() => { if (target && !sending) field.current?.focus({ preventScroll: true }); }, [target, sending]);
  useLayoutEffect(() => {
    const node = field.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.min(TALLEST, node.scrollHeight + node.offsetHeight - node.clientHeight)}px`;
  }, [body, target]);
  const caret = (from: number, to = from) => requestAnimationFrame(() => { field.current?.focus(); field.current?.setSelectionRange(from, to); });
  const markCode = () => {
    const { selectionStart: from, selectionEnd: to } = field.current!;
    if (composer.code(from, to)) caret(from + 1, to + 1);
  };
  const place = target?.kind === "create" && target.anchor.kind !== "document" ? target.anchor : null;

  return <form className="comment-composer" data-kind={kind} data-active={target !== null || undefined} onSubmit={event => { event.preventDefault(); onSend(); }}>
    {place && <div className="comment-selection-summary">
      <span className="comment-quote-text">{commentAnchorLabel(place, "quote" in place ? place.quote?.exact : null, t, 120)}</span>
      {onReposition && <Pressable title={commentAnchorSource(place, t)} aria-label={t("Choose another position")} disabled={locked} onClick={onReposition}>{t("Reselect")}</Pressable>}
      <Button variant="ghost" size="xs" iconOnly aria-label={t("Close composer")} disabled={locked} onClick={onClose}><X /></Button>
    </div>}
    {target && destination}
    <div className="comment-field">
      <Textarea hidden={previewed} ref={field} rows={1} aria-label={t(kind === "reply" ? "Reply" : "Comment")} placeholder={placeholder} maxLength={COMMENT_LIMITS.body}
        value={body} disabled={(sending && target !== null) || waiting}
        onFocus={() => { if (!target) onStart?.(); }}
        onChange={event => { if (!target) onStart?.(); composer.type(event.target.value); }}
        onPaste={event => {
          const files = [...event.clipboardData.files];
          if (!files.length) return;
          event.preventDefault();
          composer.addImages(files);
        }}
        onKeyDown={event => {
          if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.nativeEvent.isComposing) return;
          event.preventDefault();
          onSend();
        }} />
      {previewed && <div className="comment-body comment-body-preview">
        <CommentBody body={body || placeholder} mentions={text.mentions} format={text.format} />
      </div>}
      {target && <ImageUploads composer={composer} writing={writing} endpoint={endpoint} shareToken={shareToken} disabled={busy}>
        <MentionPicker key={JSON.stringify(scopeOf(target))} endpoint={endpoint} shareToken={shareToken} textarea={field} scope={scopeOf(target)} disabled={busy || preview}
          onInsert={(person, from, to) => { const end = composer.mention(person, from, to); if (end !== null) caret(end); }} />
        <Pressable disabled={busy || preview} title={t("Code format: for field names, filenames or code snippets.")} aria-label={t("Code format")}
          onClick={markCode}><Code size={16} /></Pressable>
        <Pressable disabled={busy} aria-pressed={preview} aria-label={preview ? t("Back to editing") : t("Preview comment style")}
          title={preview ? t("Back to editing") : t("Preview comment style")} onClick={composer.togglePreview}><Eye size={16} /></Pressable>
      </ImageUploads>}
      <div className="comment-compose-footer">
        {written && <span title={t("Draft saved in this tab")}>{saved && t("Draft saved")}</span>}
        {written && kind !== "edit" && <Pressable disabled={locked} onClick={onDiscard}>{t("Discard draft")}</Pressable>}
        {kind === "edit" ? <>
          <Button variant="ghost" size="sm" disabled={locked} onClick={onDiscard}>{t("Cancel")}</Button>
          <Button variant="primary" size="sm" type="submit" disabled={locked || !written || conflict !== null}>{t("Save")}</Button>
        </> : <Button variant="primary" size="sm" iconOnly type="submit" aria-label={t("Send")} title={t("Send (Ctrl or ⌘ + Enter)")}
          disabled={locked || !written || conflict !== null}><ArrowUp /></Button>}
      </div>
    </div>
    {body.length >= COMMENT_LIMITS.body * 0.9 && <small className="comment-character-count">{body.length} / {COMMENT_LIMITS.body}</small>}
    {target && notices}
    {target && conflict && <div className="comment-conflict">
      <p>{t("Latest saved comment:")}</p>
      <blockquote>{conflict.content.state === "visible" ? conflict.content.body : t("This comment was deleted.")}</blockquote>
      {conflict.content.state === "visible" && <Button type="button" variant="secondary" size="sm" onClick={onAcceptConflict}>
        {t("Keep my draft and use this revision")}
      </Button>}
    </div>}
  </form>;
}
