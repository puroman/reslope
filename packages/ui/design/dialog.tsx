import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { cva } from "class-variance-authority";
import { X } from "lucide-react";
import type { ComponentPropsWithRef, ReactElement, ReactNode } from "react";
import { AlertDialog, AlertDialogContent, AlertDialogTrigger } from "./alert-dialog";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { Button } from "./button";

type DialogProps = Pick<BaseDialog.Root.Props, "open" | "onOpenChange" | "onOpenChangeComplete" | "disablePointerDismissal"> &
  Pick<BaseDialog.Popup.Props, "initialFocus" | "finalFocus"> & {
    title: ReactNode;
    description?: ReactNode;
    children?: ReactNode;
    footer?: ReactNode;
    trigger?: ReactElement;
    alert?: boolean;
    size?: "default" | "wide" | "expanded" | "drawer";
    placement?: "center" | "top";
    closeDisabled?: boolean;
    className?: string;
  };

const dialogVariants = cva("", {
  variants: {
    size: {
      default: "",
      wide: "sm:w-[min(--spacing(130),100%)]",
      expanded: "sm:w-[min(--spacing(220),100%)]",
      drawer: ["self-stretch sm:-my-4 sm:-me-4 sm:max-h-none sm:self-stretch sm:justify-self-end sm:rounded-e-none",
        "data-starting-style:translate-x-6 data-starting-style:translate-y-0 data-ending-style:translate-x-6 data-ending-style:translate-y-0",
        "sm:data-starting-style:scale-100 sm:data-ending-style:scale-100"],
    },
    placement: { center: "", top: "sm:self-start sm:[@media(min-height:40rem)]:mt-16 sm:[@media(min-height:40rem)]:max-h-[calc(100%_-_--spacing(16))]" },
  },
});

export function NativeDialog(props: ComponentPropsWithRef<"dialog">) {
  return <dialog {...props} />;
}

export function Dialog({ title, description, footer, children, trigger, alert, initialFocus, finalFocus,
  size = "default", placement = "center", closeDisabled, className, ...props }: DialogProps) {
  const { t } = useUi();
  const content = <AlertDialogContent className={cn(dialogVariants({ size, placement }), className)} initialFocus={initialFocus} finalFocus={finalFocus} data-size={size}
    data-placement={placement === "top" ? "top" : undefined}>
    <header className="ds-dialog-head flex items-start gap-2 ps-5 pe-4 pt-4 pb-2">
      <BaseDialog.Title className="ds-dialog-title m-0 max-h-[40dvh] min-w-0 flex-1 overflow-y-auto py-1 text-title font-semibold wrap-anywhere sm:py-0.75 sm:text-md">{title}</BaseDialog.Title>
      {!alert && <BaseDialog.Close disabled={closeDisabled} render={<Button variant="ghost" size="sm" iconOnly aria-label={t("Close")} />}>
        <X aria-hidden="true" />
      </BaseDialog.Close>}
    </header>
    {(description != null || children != null) && <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-4 overflow-auto px-5 pt-2 pb-4 [scrollbar-gutter:stable]", size === "drawer" && "flex-1 grid-rows-[minmax(0,1fr)]")}>
      {description != null && <BaseDialog.Description className="m-0 text-(--color-text-secondary) wrap-anywhere">{description}</BaseDialog.Description>}
      {children}
    </div>}
    {footer != null && footer !== false && <footer className="ds-dialog-foot flex flex-wrap justify-end gap-2 border-t border-border px-5 py-3">{footer}</footer>}
  </AlertDialogContent>;

  if (alert) return <AlertDialog {...props}>
    {trigger && <AlertDialogTrigger render={trigger} />}
    {content}
  </AlertDialog>;
  return <BaseDialog.Root {...props}>
    {trigger && <BaseDialog.Trigger render={trigger} />}
    {content}
  </BaseDialog.Root>;
}
