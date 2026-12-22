import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { Code, Eye, X } from "lucide-react";
import { COMMENT_LIMITS } from "@reslope/contracts/discussions/contracts";
import { Button, Pressable, Textarea } from "../design";
import { CommentBody } from "./comment-body";
import { scopeOf, type Composer, type ComposerState } from "./core/composer";
import { hasContent } from "./core/drafts";
import { ImageUploads } from "./image-uploads";
import { useT } from "./locale";
import { MentionPicker } from "./mention-picker";
import { commentAnchorLabel, commentAnchorSource } from "./presentation";
import "./composer-form.css";

/** Keeps a floating form next to the chosen position and inside the window. On narrow screens the stylesheet places it. */
function useFloatingPlace(position: { x: number; y: number } | null) {
  const form = useRef<HTMLElement>(null);
  const x = position?.x, y = position?.y;
  useLayoutEffect(() => {
    const node = form.current;
    if (!node || x === undefined || y === undefined) return;
    const place = () => {
      const { width, height } = node.getBoundingClientRect();
      const wide = innerWidth >= 900, below = y + 12;
      const top = below + height < innerHeight ? below : y - height - 44;
      node.style.left = wide ? `${Math.max(12, Math.min(x, innerWidth - width - 64))}px` : "";
      node.style.top = wide ? `${Math.max(64, Math.min(top, innerHeight - height - 12))}px` : "";
      node.style.bottom = wide ? "auto" : "";
    };
    const resized = new ResizeObserver(place);
    resized.observe(node);
    window.addEventListener("resize", place);
    return () => {
      resized.disconnect();
      window.removeEventListener("resize", place);
      node.style.left = node.style.top = node.style.bottom = "";
    };
  }, [x, y]);
  return form;
}

/** The full form for a comment, a reply or an edit. */
export function ComposerForm({ composer, writing, target, busy, endpoint, shareToken, source, floating, position, notices, destination, onSend, onClose, onDiscard, onReposition, onAcceptConflict }: {
  composer: Composer; writing: ComposerState; target: NonNullable<ComposerState["target"]>; busy: boolean; endpoint: string; shareToken?: string;
  /** The version and discussion a reply or an edit belongs to. */
  source: string;
  floating: boolean; position: { x: number; y: number } | null;
  /** What went wrong, above the destination. */
  notices: ReactNode; destination: ReactNode;
  onSend: () => void; onClose: () => void; onDiscard: () => void; onReposition: () => void; onAcceptConflict: () => void;
}) {
  const t = useT();
  const field = useRef<HTMLTextAreaElement>(null);
  const form = useFloatingPlace(floating ? position : null);
  const { text, sending, preview, uploading, conflict } = writing;
  const locked = busy || uploading, scope = scopeOf(target), written = hasContent({ body: text.body, attachments: text.images });
  useEffect(() => { if (!sending) field.current?.focus(); }, [target, floating, sending]);
  useLayoutEffect(() => {
    const node = field.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.min(240, Math.max(104, node.scrollHeight))}px`;
  }, [text.body, target, floating]);
  const caret = (from: number, to = from) => requestAnimationFrame(() => { field.current?.focus(); field.current?.setSelectionRange(from, to); });
  const markCode = () => {
    const { selectionStart: from, selectionEnd: to } = field.current!;
    if (composer.code(from, to)) caret(from + 1, to + 1);
  };

  return <section ref={form} role="dialog" aria-modal="false" aria-labelledby="comment-compose-title"
    className={`comment-composer ${floating ? "comment-composer-floating" : "comment-composer-inline"}`}>
    <div className="comment-panel-heading">
      <h2 id="comment-compose-title">{t({ create: "Add comment", reply: "Reply", edit: "Edit comment" }[target.kind])}</h2>
      <Pressable aria-label={t("Close composer")} disabled={locked} onClick={onClose}><X size={16} /></Pressable>
    </div>
    {target.kind !== "create" ? <p className="comment-scope">{source}</p> : <div className="comment-selection-summary">
      <span className="comment-quote-text">{commentAnchorLabel(target.anchor, "quote" in target.anchor ? target.anchor.quote?.exact : null, t)}</span>
      <div className="comment-quote-source"><span>{commentAnchorSource(target.anchor, t)}</span>
        <Pressable aria-label={t("Choose another position")} disabled={locked} onClick={onReposition}>{t("Reselect")}</Pressable></div>
    </div>}
    <form onSubmit={event => { event.preventDefault(); onSend(); }}>
      <Textarea hidden={preview} ref={field} aria-label={t("Comment")} placeholder={t("Write your feedback…")} maxLength={COMMENT_LIMITS.body}
        value={text.body} disabled={sending} onChange={event => composer.type(event.target.value)}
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
      {preview && <div className="comment-body comment-body-preview">
        <CommentBody body={text.body || t("Write your feedback…")} mentions={text.mentions} format={text.format} />
      </div>}
      <div className="comment-format-tools">
        <MentionPicker key={JSON.stringify(scope)} endpoint={endpoint} shareToken={shareToken} textarea={field} scope={scope} disabled={busy || preview}
          onInsert={(person, from, to) => { const end = composer.mention(person, from, to); if (end !== null) caret(end); }} />
        <Pressable disabled={busy || preview} title={t("Code format: for field names, filenames or code snippets.")} aria-label={t("Code format")}
          onClick={markCode}><Code size={16} /></Pressable>
        <Pressable disabled={busy} aria-pressed={preview} onClick={composer.togglePreview}>
          <Eye size={16} />{preview ? t("Back to editing") : t("Preview comment style")}
        </Pressable>
      </div>
      <ImageUploads composer={composer} writing={writing} endpoint={endpoint} shareToken={shareToken} disabled={busy} />
      {text.body.length >= COMMENT_LIMITS.body * 0.9 && <small className="comment-character-count">{text.body.length} / {COMMENT_LIMITS.body}</small>}
      {notices}
      {conflict && <div className="comment-conflict">
        <p>{t("Latest saved comment:")}</p>
        <blockquote>{conflict.content.state === "visible" ? conflict.content.body : t("This comment was deleted.")}</blockquote>
        {conflict.content.state === "visible" && <Button type="button" variant="secondary" size="sm" onClick={onAcceptConflict}>
          {t("Keep my draft and use this revision")}
        </Button>}
      </div>}
      {destination}
      <div className="comment-compose-footer">
        {written && <Pressable disabled={locked} onClick={onDiscard}>{t("Discard draft")}</Pressable>}
        <span title={t("Draft saved in this tab")}>{writing.saved && t("Draft saved")}</span>
        <Button variant="primary" size="md" disabled={locked || !written || conflict !== null} type="submit">{busy ? t("Saving…") : t("Send")}</Button>
      </div>
    </form>
  </section>;
}
