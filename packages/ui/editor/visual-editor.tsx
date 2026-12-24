import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import { AlertTriangle, Code2, Eye, Info, Loader2, MousePointerClick, RotateCw } from "lucide-react";
import { EDITOR_NONCE_HEADER, EDITOR_PROTOCOL, EDITOR_VERSION_HEADER, type EditorMessage, type FrameMessage } from "@reslope/contracts/editor/protocol";
import type { applyTextPatches } from "@reslope/contracts/editor/text-writeback";
import { cn } from "../cn";
import { Button, Pressable } from "../design";
import { smallText } from "../design/overlay";
import { useUi } from "../runtime";
import {
  checkServedVersion, editFrameUrl, FRAME_BLOCKED_MESSAGE, readFrameStats, statsCopy, unmappableNotice, VERSION_DRIFT_MESSAGE,
  writebackNotice, type FrameStats,
} from "./editing";
import { HtmlFrame } from "./html-frame";
import { useEditorServices } from "./runtime";

const READY_DEADLINE_MS = 8000;
const HANDSHAKE_RETRY_MS = 600;
const SAVE_DEADLINE_MS = 5000;

interface LoadedPage {
  html: string;
  nonce: string;
  versionId: string | null;
  /** The source this page was made from. Its changes are only valid against this text. */
  source: string;
  apply: typeof applyTextPatches;
}

interface View {
  phase: "loading" | "framing" | "ready" | "failed";
  page: LoadedPage | null;
  slow: boolean;
  busy: boolean;
  dirty: boolean;
  previewing: boolean;
  stats: FrameStats | null;
  notice: string | null;
  error: string | null;
}
const START: View = { phase: "loading", page: null, slow: false, busy: false, dirty: false, previewing: false, stats: null, notice: null, error: null };

export interface VisualEditorState {
  previewing: boolean;
  dirty: boolean;
  busy: boolean;
  ready: boolean;
  togglePreview: (preview: boolean) => void;
  save: () => void;
}

interface VisualEditorProps {
  slug: string;
  versionId: string;
  baseVersionId?: string;
  readerBinding?: string;
  source: string;
  editToken: string | null;
  /** False until the browser has looked for a token. Loading the page before that could be refused. */
  tokenResolved: boolean;
  onSave: (content: string) => Promise<void>;
  onFallback: (reason: string) => void;
  onState: (state: VisualEditorState | null) => void;
}

const actions = "mt-1 flex flex-wrap justify-center gap-2";
const footItem = "inline-flex items-center gap-1.5 [&>svg]:flex-none";

/**
 * Shows the page itself and lets people double-click its text.
 *
 * The page is fetched, not navigated to: the edit token travels in a header, never in an address the
 * page's scripts could read. It runs in a sandboxed frame without our origin. Its scripts can forge
 * window messages, so everything after the first ping travels over a private MessagePort. Do not add
 * a window message listener here.
 */
export default function VisualEditor(props: VisualEditorProps) {
  const { slug, source, tokenResolved, onSave, onFallback, onState } = props;
  const { t } = useUi();
  const { request, bindPreviewData } = useEditorServices();
  const [view, update] = useReducer((before: View, change: Partial<View>): View => ({ ...before, ...change }), START);
  const { phase, page, slow, busy, dirty, previewing, stats, notice, error } = view;
  const [attempt, setAttempt] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);
  const port = useRef<MessagePort | null>(null);
  const answer = useRef<((patches: unknown[]) => void) | null>(null);

  // A save, a sign-in or another language changes these. None of that may reload a page someone is typing in.
  const latest = useRef({ ...props, t, request });
  useLayoutEffect(() => { latest.current = { ...props, t, request }; });

  useEffect(() => {
    if (!tokenResolved) return;
    const { source, versionId, baseVersionId, readerBinding, editToken, t, request, onFallback } = latest.current;
    let current = true;
    const slowTimer = window.setTimeout(() => update({ slow: true }), 4000);
    const load = async () => {
      const [response, { applyTextPatches: apply }] = await Promise.all([
        request(editFrameUrl(slug, baseVersionId, readerBinding), { headers: editToken ? { "x-edit-token": editToken } : {} }),
        import("@reslope/contracts/editor/text-writeback"), // before any typing: failing to load it on save would cost the edits
      ]);
      if (response.status === 409) {
        const body = await response.json().catch(() => null) as { error?: unknown } | null;
        if (current) onFallback(typeof body?.error === "string" ? body.error : t("This site can only be edited with Edit source."));
        return;
      }
      if (!response.ok) throw new Error(t("Loading failed ({status})", { status: response.status }));
      const served = response.headers.get(EDITOR_VERSION_HEADER), nonce = response.headers.get(EDITOR_NONCE_HEADER) ?? "";
      if (!checkServedVersion(served, baseVersionId ?? versionId)) throw new Error(t(VERSION_DRIFT_MESSAGE));
      const html = await response.text();
      if (current) update({ phase: "framing", page: { html, nonce, versionId: served, source, apply } });
    };
    load().catch(failure => {
      if (current) update({ phase: "failed", error: failure instanceof Error ? failure.message : t("Loading failed") });
    });
    return () => { current = false; window.clearTimeout(slowTimer); };
  }, [slug, tokenResolved, attempt]);

  useLayoutEffect(() => {
    if (frame.current && page?.versionId) return bindPreviewData(frame.current, page.versionId);
  }, [bindPreviewData, page]);

  const receive = useCallback((data: FrameMessage | null, nonce: string) => {
    if (data?.protocol !== EDITOR_PROTOCOL || data.nonce !== nonce) return;
    if (data.type === "ready") update({ phase: "ready", error: null });
    else if (data.type === "dirty") update({ dirty: (data.count ?? 0) > 0 });
    else if (data.type === "stats") update({ stats: readFrameStats(data) });
    else if (data.type === "unmappable") update({ notice: unmappableNotice(data.reason, latest.current.t) });
    else if (data.type === "mode") update({ previewing: data.preview === true });
    else if (data.type === "patch") answer.current?.(Array.isArray(data.patches) ? data.patches : []);
  }, []);

  const disconnect = useCallback(() => {
    port.current?.close();
    port.current = null;
  }, []);
  const connect = useCallback(() => {
    const target = frame.current?.contentWindow;
    if (!target || !page) return;
    disconnect();
    const channel = new MessageChannel();
    port.current = channel.port1;
    channel.port1.onmessage = event => receive(event.data as FrameMessage | null, page.nonce);
    target.postMessage({ protocol: EDITOR_PROTOCOL, type: "ping", nonce: page.nonce } satisfies EditorMessage, "*", [channel.port2]);
  }, [disconnect, page, receive]);
  useEffect(() => disconnect, [disconnect]);

  // The page may not listen yet, so ask again until it answers.
  useEffect(() => {
    if (phase !== "framing") return;
    connect();
    const retry = window.setInterval(connect, HANDSHAKE_RETRY_MS);
    const deadline = window.setTimeout(() => update({ phase: "failed", error: latest.current.t(FRAME_BLOCKED_MESSAGE) }), READY_DEADLINE_MS);
    return () => { window.clearInterval(retry); window.clearTimeout(deadline); };
  }, [phase, connect]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => update({ notice: null }), 12_000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Unsaved text lives in the page, so switching sends a message and never reloads it.
  const togglePreview = useCallback((preview: boolean) => {
    if (!page) return;
    update({ notice: null });
    port.current?.postMessage({ protocol: EDITOR_PROTOCOL, type: "mode", nonce: page.nonce, preview } satisfies EditorMessage);
    if (preview) frame.current?.focus();
  }, [page]);

  const save = useCallback(async () => {
    const channel = port.current;
    if (!channel || !page || busy) return;
    update({ busy: true, error: null, notice: null });
    try {
      const patches = await new Promise<unknown[]>((resolve, reject) => {
        answer.current = resolve;
        window.setTimeout(() => reject(new Error(t("The editor is not responding. Please try again"))), SAVE_DEADLINE_MS);
        channel.postMessage({ protocol: EDITOR_PROTOCOL, type: "save", nonce: page.nonce } satisfies EditorMessage);
      });
      // The page reports every change since it loaded, so each save starts from the source it was loaded with.
      const { html, applied, skipped } = page.apply(page.source, patches);
      if (!applied.length) {
        throw new Error(t(patches.length ? "These changes could not be mapped back to the source. Please use Edit source instead" : "No changes yet"));
      }
      if (html !== source) await onSave(html);
      channel.postMessage({ protocol: EDITOR_PROTOCOL, type: "saved", nonce: page.nonce, patches: applied } satisfies EditorMessage);
      update({ notice: writebackNotice(applied, skipped, t) });
    } catch (failure) {
      update({ error: failure instanceof Error ? failure.message : t("Save failed") });
    } finally {
      answer.current = null;
      update({ busy: false });
    }
  }, [busy, onSave, page, source, t]);

  useEffect(() => {
    onState({ previewing, dirty, busy, ready: phase === "ready", togglePreview, save });
  }, [onState, previewing, dirty, busy, phase, togglePreview, save]);
  useEffect(() => () => onState(null), [onState]);

  const summary = stats && statsCopy(stats, t);
  const blocked = !!summary?.blocked && !dirty;
  const reload = () => { disconnect(); update(START); setAttempt(count => count + 1); };
  const openSource = () => onFallback(t("Switched to Edit source"));

  return (
    <div className="visual-editor flex min-h-0 flex-1 flex-col">
      <div className="visual-editor-stage relative min-h-0 flex-1 bg-(--color-preview-light)">
        {page && (
          <HtmlFrame key={page.nonce} ref={frame} className="visual-editor-frame size-full border-0 bg-(--color-preview-light)" title={t("Visual editing")} html={page.html}
            sandbox="allow-scripts allow-forms allow-modals allow-popups allow-downloads"
            onLoad={() => { if (phase !== "ready") connect(); }} />
        )}
        {(phase !== "ready" || blocked) && (
          <div className="ve-loading absolute inset-0 z-(--layer-raised) grid place-content-center justify-items-center gap-2 bg-background/92 p-6 solid:bg-background text-center text-(--color-text-secondary)" role="status" aria-live="polite">
            {phase === "failed" ? <>
              <AlertTriangle size={20} aria-hidden="true" />
              <p className="ve-loading-error m-0 max-w-lg text-destructive">{error}</p>
              <div className={actions}>
                <Button type="button" variant="ghost" size="sm" onClick={reload}><RotateCw size={14} /> {t("Retry")}</Button>
                <Button type="button" variant="ghost" size="sm" onClick={openSource}><Code2 size={14} /> {t("Use Edit source instead")}</Button>
              </div>
            </> : blocked ? <>
              <AlertTriangle size={20} aria-hidden="true" />
              <p className="m-0 max-w-lg">{summary.line}</p>
              <div className={actions}>
                <Button type="button" variant="primary" size="sm" onClick={() => onFallback(t("This page can only be edited with Edit source"))}>
                  <Code2 size={14} /> {t("Edit source")}
                </Button>
              </div>
            </> : <>
              <Loader2 size={20} className="spin" aria-hidden="true" />
              <p className="m-0">{t("Loading visual editing…")}</p>
              {slow && <p className={cn("m-0", smallText)}>
                {t("Still waiting for this page to be ready. You can also")}{" "}
                <Pressable type="button" className="text-foreground underline underline-offset-2" onClick={openSource}>{t("use Edit source instead")}</Pressable>.
              </p>}
            </>}
          </div>
        )}
      </div>
      <div className={cn("visual-editor-foot flex flex-none flex-wrap items-center justify-center gap-x-4 gap-y-1.5 border-t border-border bg-card px-4 py-2 text-muted-foreground", smallText)}>
        <span className={footItem}>
          {previewing
            ? <><Eye size={14} aria-hidden="true" /> {t("Previewing: the page has its own interactions back · Switch back to Edit to change text")}</>
            : <><MousePointerClick size={14} aria-hidden="true" /> {t("Double-click any text to rewrite it · Enter to confirm · Esc to cancel")}</>}
        </span>
        {summary && !blocked && <span className={footItem} role="status"><Info size={14} aria-hidden="true" /> {summary.line}</span>}
        {notice && <span className={cn(footItem, "text-warning-foreground")} role="status"><AlertTriangle size={14} aria-hidden="true" /> {notice}</span>}
        {error && <span className="visual-editor-error font-medium text-destructive" role="alert">{error}</span>}
      </div>
    </div>
  );
}
