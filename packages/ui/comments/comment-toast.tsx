import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, X } from "lucide-react";
import { Button, Pressable } from "../design";
import { useT } from "./locale";

type Action = { label: string; run: () => void };
type Notice = { text: string; success: boolean; action?: Action };
/** A notice with something to press stays longer. */
const BRIEF = 3000, WITH_ACTION = 8000;
type Toast = { notice: Notice; setNotice: (problem: string) => void; showSuccess: (text: string, action?: Action) => void };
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
  return text && createPortal(<div className="comment-workspace comment-notice" data-success={success} role="status">
    {success && <Check size={16} />}{text}
    {action && <Button variant="ghost" size="xs" className="comment-notice-action" onClick={() => { setNotice(""); action.run(); }}>{action.label}</Button>}
    <Pressable aria-label={t("Dismiss")} onClick={() => setNotice("")}><X size={14} /></Pressable>
  </div>, document.body);
}
