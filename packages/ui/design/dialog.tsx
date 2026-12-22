import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import type { ComponentPropsWithRef, ReactElement, ReactNode } from "react";
import { AlertDialog, AlertDialogContent, AlertDialogTrigger } from "./alert-dialog";
import { useUi } from "../runtime";
import { Button } from "./button";
import "./dialog.css";

type DialogProps = Pick<BaseDialog.Root.Props, "open" | "onOpenChange" | "onOpenChangeComplete" | "disablePointerDismissal"> &
  Pick<BaseDialog.Popup.Props, "initialFocus" | "finalFocus"> & {
    title: ReactNode;
    description?: ReactNode;
    children?: ReactNode;
    footer?: ReactNode;
    trigger?: ReactElement;
    alert?: boolean;
    headerActions?: ReactNode;
    size?: "default" | "wide" | "expanded" | "drawer";
    placement?: "center" | "top";
    closeDisabled?: boolean;
    className?: string;
  };
const classes = { backdrop: "ds-scrim", viewport: "ds-dialog-viewport", popup: "ds-dialog" };

export function NativeDialog(props: ComponentPropsWithRef<"dialog">) {
  return <dialog {...props} />;
}

export function Dialog({ title, description, footer, children, trigger, alert, initialFocus, finalFocus,
  headerActions, size = "default", placement = "center", closeDisabled, className, ...props }: DialogProps) {
  const { t } = useUi();
  const content = <AlertDialogContent classes={className ? { ...classes, popup: `ds-dialog ${className}` } : classes} initialFocus={initialFocus} finalFocus={finalFocus} data-size={size}
    data-placement={placement === "top" ? "top" : undefined}>
    <header className="ds-dialog-head">
      <BaseDialog.Title className="ds-dialog-title">{title}</BaseDialog.Title>
      {headerActions}
      {!alert && <BaseDialog.Close disabled={closeDisabled} render={<Button variant="ghost" size="sm" iconOnly aria-label={t("Close")} />}>
        <X aria-hidden="true" />
      </BaseDialog.Close>}
    </header>
    {(description != null || children != null) && <div className="ds-dialog-body">
      {description != null && <BaseDialog.Description className="ds-dialog-description">{description}</BaseDialog.Description>}
      {children}
    </div>}
    {footer != null && footer !== false && <footer className="ds-dialog-foot">{footer}</footer>}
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
