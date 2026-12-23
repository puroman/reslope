import "./alert-dialog.css";

// Alert dialog primitive: Base UI AlertDialog with shadcn's recipe. Modal, focus-trapped and
// labelled by its title and description; the host decides when it may close.
import { AlertDialog as BaseAlertDialog } from "@base-ui/react/alert-dialog";
import type { ComponentProps } from "react";

export const AlertDialog = BaseAlertDialog.Root;
export const AlertDialogTrigger = BaseAlertDialog.Trigger;

export function AlertDialogContent({ className, children, classes, ...props }: ComponentProps<typeof BaseAlertDialog.Popup> & {
  classes?: { backdrop: string; viewport: string; popup: string };
}) {
  return <BaseAlertDialog.Portal>
    <BaseAlertDialog.Backdrop className={classes?.backdrop ?? "ds-alert-backdrop"} />
    <BaseAlertDialog.Viewport className={classes?.viewport ?? "ds-alert-viewport"}>
      <BaseAlertDialog.Popup className={classes?.popup ?? (className ? `ds-alert-popup ${className}` : "ds-alert-popup")} {...props}>{children}</BaseAlertDialog.Popup>
    </BaseAlertDialog.Viewport>
  </BaseAlertDialog.Portal>;
}
