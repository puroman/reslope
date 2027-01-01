import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, X } from "lucide-react";
import { cn } from "../cn";
import { Button } from "../design";
import { bodyText } from "./classes";
import { Exit } from "./exit";
import { useT } from "./locale";

type Action = { label: string; run: () => void };
type Notice = { text: string; success: boolean; action?: Action };
/** A notice with something to press stays longer. */
const BRIEF = 3000, WITH_ACTION = 8000;
type Toast = { notice: Notice; setNotice: (problem: string) => void; showSuccess: (text: string, action?: Action) => void };
const noticeClass = cn("comment-workspace comment-notice fixed left-1/2 z-(--layer-toast) flex w-max max-w-[calc(100vw-var(--space-8))] -translate-x-1/2 items-center gap-3 rounded-box py-2 ps-3 pe-2", bodyText,
  "bg-foreground text-background [&_button]:outline-background shadow-(--shadow-md) max-sm:top-[calc(var(--space-16)+env(safe-area-inset-top))] sm:bottom-[calc(var(--reader-bottom,--spacing(0))+var(--space-5)+env(safe-area-inset-bottom))]",
  "transition-[opacity,scale] duration-(--duration-fast) ease-(--ease-out) starting:scale-98 starting:opacity-0 in-data-leaving:scale-98 in-data-leaving:opacity-0");
/** The notice is dark on a light page and the other way round, so its buttons take its own color. */
const noticeButton = "text-inherit hover:bg-background/16 hover:text-inherit";
const ToastContext = createContext<Toast | null>(null);

/** Keeps the one notice of the discussion screens. A success leaves by itself; a problem stays until it is dismissed. */
export function CommentToastProvider({ children }: { children: ReactNode }) {
  const [notice, show] = useState<Notice>({ text: "", success: false });
  useEffect(() => {
    if (!notice.success) return;
    const timer = setTimeout(() => show({ text: "", success: false }), notice.action ? WITH_ACTION : BRIEF);
    return () => clearTimeout(timer);
  }, [notice]);
  const setNotice = useCallback((text: string) => show({ text, success: false }), []);
  const showSuccess = useCallback((text: string, action?: Action) => show({ text, success: true, action }), []);
  const toast = useMemo(() => ({ notice, setNotice, showSuccess }), [notice, setNotice, showSuccess]);
  return <ToastContext.Provider value={toast}>{children}</ToastContext.Provider>;
}

export function useCommentToast() {
  const toast = useContext(ToastContext);
  if (!toast) throw new Error("Missing comment toast");
  return toast;
}

export function CommentToast() {
  const t = useT(), { notice: { text, success, action }, setNotice } = useCommentToast();
  // The server renders this too, and has no document.
  const [used, setUsed] = useState(false);
  if (text && !used) setUsed(true);
  return used && createPortal(<Exit>{text && <div className={noticeClass} data-success={success} role="status">
    {success && <Check size={16} />}{text}
    {action && <Button variant="ghost" size="xs" className={cn("comment-notice-action underline underline-offset-3", noticeButton)} onClick={() => { setNotice(""); action.run(); }}>{action.label}</Button>}
    <Button variant="ghost" size="xs" iconOnly className={noticeButton} aria-label={t("Dismiss")} onClick={() => setNotice("")}><X size={14} /></Button>
  </div>}</Exit>, document.body);
}
