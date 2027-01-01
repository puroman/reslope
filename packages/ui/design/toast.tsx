import { Toast as BaseToast, type ToastObject } from "@base-ui/react/toast";
import { Check, X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { Button } from "./button";
import { focusRing } from "./control-classes";
import { overlaySurface, smallText } from "./overlay";

// The title keeps wrapping inside Share, which holds its own headings to one line.
const popup = cn("ds-toast", overlaySurface, focusRing, "focus-visible:-outline-offset-2", "max-w-full data-limited:hidden",
  "transition-[opacity,scale,translate] duration-(--duration-slow) ease-(--ease-out)",
  "data-starting-style:translate-y-2 data-starting-style:scale-98 data-starting-style:opacity-0",
  "data-ending-style:translate-y-2 data-ending-style:scale-98 data-ending-style:opacity-0");

export const useToast = BaseToast.useToastManager;

export function Toast({ toast }: { toast: ToastObject<object> }) {
  const { t } = useUi();
  return <BaseToast.Root toast={toast} className={popup}>
    <BaseToast.Content className="box-border flex min-h-10 items-center gap-2 p-1 ps-3">
      {toast.type === "success" && <Check className="shrink-0 text-success" aria-hidden="true" />}
      <div className="min-w-0 wrap-anywhere">
        {toast.title != null && <BaseToast.Title className="ds-toast-title m-0 text-base/6 font-medium whitespace-normal! sm:text-sm/5" />}
        {toast.description != null && <BaseToast.Description className={cn(smallText, "m-0")} />}
      </div>
      {toast.actionProps && <BaseToast.Action render={<Button size="sm" variant="ghost" className="shrink-0" />} />}
      <BaseToast.Close render={<Button size="sm" variant="ghost" iconOnly className="shrink-0" aria-label={t("Dismiss")} />}>
        <X aria-hidden="true" />
      </BaseToast.Close>
    </BaseToast.Content>
  </BaseToast.Root>;
}

export const ToastProvider = BaseToast.Provider;

export function ToastViewport({ className }: { className?: string }) {
  const { toasts } = useToast();
  const { t } = useUi();
  return <BaseToast.Viewport className={cn("ds-toast-region fixed inset-x-0 bottom-[calc(var(--reader-bottom,--spacing(0))+max(--spacing(6),env(safe-area-inset-bottom,--spacing(0))))] z-(--layer-toast) mx-auto box-border grid w-max grid-cols-[minmax(0,1fr)] max-w-[calc(100%_-_--spacing(8))] justify-items-center gap-2", className)} aria-label={t("Notifications")}>
    {toasts.map(toast => <Toast key={toast.id} toast={toast} />)}
  </BaseToast.Viewport>;
}

export function ToastRegion({ children }: { children: ReactNode }) {
  return <BaseToast.Provider>
    {children}
    <BaseToast.Portal><ToastViewport /></BaseToast.Portal>
  </BaseToast.Provider>;
}
