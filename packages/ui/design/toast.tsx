import { Toast as BaseToast, type ToastObject } from "@base-ui/react/toast";
import { Check, X } from "lucide-react";
import type { ReactNode } from "react";
import { useUi } from "../runtime";
import { Button } from "./button";
import "./toast.css";

export const useToast = BaseToast.useToastManager;

export function Toast({ toast }: { toast: ToastObject<object> }) {
  const { t } = useUi();
  return <BaseToast.Root toast={toast} className="ds-toast">
    <BaseToast.Content className="ds-toast-content">
      {toast.type === "success" && <Check className="ds-toast-success" aria-hidden="true" />}
      <div className="ds-toast-copy">
        {toast.title != null && <BaseToast.Title className="ds-toast-title" />}
        {toast.description != null && <BaseToast.Description className="ds-toast-description" />}
      </div>
      {toast.actionProps && <BaseToast.Action render={<Button size="sm" variant="ghost" />} />}
      <BaseToast.Close render={<Button size="sm" variant="ghost" iconOnly aria-label={t("Dismiss")} />}>
        <X aria-hidden="true" />
      </BaseToast.Close>
    </BaseToast.Content>
  </BaseToast.Root>;
}

export const ToastProvider = BaseToast.Provider;

export function ToastViewport({ className = "" }: { className?: string }) {
  const { toasts } = useToast();
  const { t } = useUi();
  return <BaseToast.Viewport className={`ds-toast-region ${className}`} aria-label={t("Notifications")}>
    {toasts.map(toast => <Toast key={toast.id} toast={toast} />)}
  </BaseToast.Viewport>;
}

export function ToastRegion({ children }: { children: ReactNode }) {
  return <BaseToast.Provider>
    {children}
    <BaseToast.Portal><ToastViewport /></BaseToast.Portal>
  </BaseToast.Provider>;
}
