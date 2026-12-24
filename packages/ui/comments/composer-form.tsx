import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUp, Code, Eye, Loader2, X } from "lucide-react";
import { COMMENT_LIMITS } from "@reslope/contracts/discussions/contracts";
import { cn } from "../cn";
import { Button, Pressable, Textarea } from "../design";
import { bodyText, composerTool, microText, quietText } from "./classes";
import { CommentBody } from "./comment-body";
import { scopeOf, type Composer, type ComposerState, type Target } from "./core/composer";
import { hasContent } from "./core/drafts";
import { ImageUploads } from "./image-uploads";
import { useT } from "./locale";
import { MentionPicker } from "./mention-picker";
import { commentAnchorLabel, commentAnchorSource, lastWords, quoteText } from "./presentation";

const TALLEST = 240;

/* The box looks like one field: the frame shows the focus, not the text area inside. */
const fieldClass = cn("comment-field relative flex flex-wrap items-end rounded-[10px] border border-(--color-border-field) bg-background p-1 inset-shadow-[0_1px_--theme(--color-black/4%)] dark:bg-input/32 dark:inset-shadow-[0_1px_--theme(--color-white/6%)]",
  "outline-brand/45 has-[>textarea:focus]:border-ring has-[>textarea:focus]:outline-3");
const textClass = "max-h-60 min-h-7 w-auto min-w-0 flex-1 resize-none rounded-none border-0 bg-transparent px-2 py-1 inset-shadow-none focus:outline-0 sm:min-h-7 pointer-coarse:min-h-11 pointer-coarse:py-2.5 dark:bg-transparent dark:inset-shadow-none";
/** Nothing to send yet: the button waits in the background instead of standing out. */
const sendClass = "disabled:bg-(--color-bg-active) disabled:text-muted-foreground disabled:opacity-100 disabled:shadow-none";
const draftButton = "text-muted-foreground disabled:text-foreground pointer-coarse:min-h-11";

export interface ComposerFormProps {
  composer: Composer; writing: ComposerState; kind: Target["kind"];
  /** What this box writes, or null while the reader writes somewhere else or nowhere. */
  target: Target | null;
  busy: boolean;
  /** The reader is dragging files over the comments. */
  dropping?: boolean;
  /** A draft may still come back into the box. */
  waiting?: boolean;
  endpoint: string; shareToken?: string; placeholder: string;
  /** What went wrong, under the text. */
  notices?: ReactNode; destination?: ReactNode;
  /** The reader starts to write here. */
  onStart?: () => void;
  onSend: () => void; onClose: () => void; onDiscard: () => void; onReposition?: () => void; onAcceptConflict: () => void;
}

/** The words the comment will be about, in at most two lines: the first and the last ones. A press shows them all. */
function PlaceQuote({ text }: { text: string }) {
  const t = useT();
  const [whole, setWhole] = useState(false);
  const last = lastWords(text), quote = "comment-quote-text min-w-0 flex-1 border-l-2 border-ring ps-2 text-left text-(--color-text-secondary)";
  if (last === null) return <span className={cn(quote, "line-clamp-2 wrap-anywhere")}>{text}</span>;
  return <Pressable className={cn(quote, "rounded-e-sm hover:text-foreground")} aria-expanded={whole} title={whole ? undefined : t("Show the whole passage")} onClick={() => setWhole(!whole)}>
    {whole ? <span className="block max-h-30 overflow-auto overscroll-contain wrap-anywhere">{text}</span>
      : <><span className="block truncate">{text.slice(0, 200)}</span><span className="block truncate" aria-hidden="true">{last}</span></>}
  </Pressable>;
}

/** A quick answer needs no sign that the text is on its way. */
const SOON = 300;
function Sending() {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const timer = setTimeout(setSlow, SOON, true); return () => clearTimeout(timer); }, []);
  return slow ? <Loader2 className="spin" /> : <ArrowUp />;
}

/** The box to write a comment, a reply or an edit. It stands where the text will appear, and it is one line until it is used. */
export function ComposerForm({ composer, writing, kind, target, busy, dropping, waiting, endpoint, shareToken, placeholder, notices, destination, onStart, onSend, onClose, onDiscard, onReposition, onAcceptConflict }: ComposerFormProps) {
  const t = useT();
  const field = useRef<HTMLTextAreaElement>(null);
  const { text, sending, preview, uploading, conflict, saved } = writing;
  const body = target ? text.body : "", previewed = preview && target !== null;
  const written = target !== null && hasContent({ body, attachments: text.images });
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
  const underway = sending && target !== null;
  const place = target?.kind === "create" && target.anchor.kind !== "document" ? target.anchor : null;
  const placeText = place ? commentAnchorLabel(place, "quote" in place ? quoteText(place.quote) : null, t, Infinity) : "";

  return <form className={cn("comment-composer grid grid-cols-[minmax(0,1fr)] gap-2 [.place-card>&]:p-2", kind === "reply" && "flex-none p-2")} data-kind={kind} data-active={target !== null || undefined} onSubmit={event => { event.preventDefault(); if (!busy) onSend(); }}>
    {place && <div className={cn("flex items-start gap-1", quietText)}>
      <PlaceQuote key={placeText} text={placeText} />
      {onReposition && <Button variant="ghost" size="xs" title={commentAnchorSource(place, t)} aria-label={t("Choose another position")} disabled={busy} onClick={onReposition}>{t("Reselect")}</Button>}
      <Button variant="ghost" size="xs" iconOnly aria-label={t("Close composer")} disabled={busy} onClick={onClose}><X /></Button>
    </div>}
    {target && destination}
    <div className={fieldClass}>
      <Textarea className={cn(textClass, target && "flex-[1_0_100%]", underway && "text-muted-foreground")} hidden={previewed} ref={field} rows={1} aria-label={t(kind === "reply" ? "Reply" : "Comment")} placeholder={placeholder} maxLength={COMMENT_LIMITS.body}
        value={body} disabled={waiting} readOnly={underway} aria-busy={underway || undefined}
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
          if (!busy) onSend();
        }} />
      {previewed && <div className={cn("comment-body comment-body-preview max-h-60 flex-[1_0_100%] overflow-auto px-2 py-1 wrap-anywhere whitespace-pre-wrap", bodyText)}>
        <CommentBody body={body || placeholder} mentions={text.mentions} format={text.format} />
      </div>}
      {target && <ImageUploads composer={composer} writing={writing} endpoint={endpoint} shareToken={shareToken} disabled={busy}>
        <MentionPicker key={JSON.stringify(scopeOf(target))} endpoint={endpoint} shareToken={shareToken} textarea={field} scope={scopeOf(target)} disabled={busy || preview}
          onInsert={(person, from, to) => { const end = composer.mention(person, from, to); if (end !== null) caret(end); }} />
        <Button variant="ghost" size="sm" iconOnly className={composerTool} disabled={busy || preview} title={t("Code format: for field names, filenames or code snippets.")} aria-label={t("Code format")}
          onClick={markCode}><Code /></Button>
        <Button variant="ghost" size="sm" iconOnly className={composerTool} disabled={busy} pressed={preview} aria-label={preview ? t("Back to editing") : t("Preview comment style")}
          title={preview ? t("Back to editing") : t("Preview comment style")} onClick={composer.togglePreview}><Eye /></Button>
      </ImageUploads>}
      <div className="comment-compose-footer ms-auto flex items-center gap-2">
        {written && <span className={cn("text-muted-foreground max-sm:hidden", microText)} title={t("Draft saved in this tab")}>{saved && t("Draft saved")}</span>}
        {written && kind !== "edit" && <Button variant="ghost" size="xs" className={cn(draftButton, microText, "sm:text-2xs/4")} disabled={busy} onClick={onDiscard}>{t("Discard draft")}</Button>}
        {kind === "edit" ? <>
          <Button variant="ghost" size="sm" disabled={busy} onClick={onDiscard}>{t("Cancel")}</Button>
          <Button variant="primary" size="sm" type="submit" className={sendClass} aria-disabled={busy || undefined} disabled={uploading || !written || conflict !== null}>{t("Save")}</Button>
        </> : <Button variant="primary" size="sm" iconOnly type="submit" className={sendClass} aria-label={t(underway ? "Sending…" : "Send")} title={t("Send (Ctrl or ⌘ + Enter)")}
          aria-disabled={busy || undefined} disabled={uploading || !written || conflict !== null}>{underway ? <Sending /> : <ArrowUp />}</Button>}
      </div>
      {dropping && (target || !writing.target) && <div className={cn("comment-drop pointer-events-none absolute -inset-px grid place-items-center rounded-[10px] outline-2 outline-dashed outline-ring bg-card/92 font-medium", bodyText)}>{t("Drop to attach")}</div>}
    </div>
    {body.length >= COMMENT_LIMITS.body * 0.9 && <small className={cn("text-right text-muted-foreground", microText)}>{body.length} / {COMMENT_LIMITS.body}</small>}
    {target && notices}
    {target && conflict && <div className={cn("comment-conflict grid justify-items-start gap-2 rounded-lg bg-accent p-2", quietText, "text-foreground")}>
      <p className="m-0">{t("Latest saved comment:")}</p>
      <blockquote className="m-0 max-h-30 overflow-auto wrap-anywhere whitespace-pre-wrap">{conflict.content.state === "visible" ? conflict.content.body : t("This comment was deleted.")}</blockquote>
      {conflict.content.state === "visible" && <Button type="button" variant="secondary" size="sm" onClick={onAcceptConflict}>
        {t("Keep my draft and use this revision")}
      </Button>}
    </div>}
  </form>;
}
