// Alert dialog primitive: Base UI AlertDialog with shadcn's recipe. Modal, focus-trapped and
// labelled by its title and description; the host decides when it may close.
import { AlertDialog as BaseAlertDialog } from "@base-ui/react/alert-dialog";
import type { ComponentProps } from "react";
import { cn } from "../cn";

export const AlertDialog = BaseAlertDialog.Root;
export const AlertDialogTrigger = BaseAlertDialog.Trigger;

const backdrop = "ds-scrim fixed inset-0 z-(--layer-dialog) bg-(--color-scrim) transition-opacity duration-(--duration-base) ease-(--ease-out) data-starting-style:opacity-0 data-ending-style:opacity-0";
// The tracks stay inside the screen, so a long title or footer cannot push the dialog past its edge.
const viewport = "fixed inset-0 z-(--layer-dialog) box-border grid grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center pt-4 sm:p-4";
// Opaque and without a resting transform or filter: a toast region inside it is fixed to the screen.
const popup = cn("ds-dialog box-border flex max-h-full min-h-0 w-full flex-col self-end rounded-t-2xl border border-border bg-popover pb-[env(safe-area-inset-bottom,--spacing(0))] text-base/6 text-popover-foreground outline-none!",
  "sm:w-[min(--spacing(110),100%)] sm:self-center sm:rounded-2xl sm:pb-0 sm:text-sm/5",
  "shadow-[0_32px_72px_-24px_--theme(--color-black/42%),0_4px_14px_-4px_--theme(--color-black/10%)]",
  "dark:shadow-[0_32px_72px_-24px_--theme(--color-black/100%),0_4px_14px_-4px_--theme(--color-black/60%)]",
  "transition-[opacity,scale,translate] duration-[var(--duration-base),var(--duration-slow),var(--duration-slow)] ease-(--ease-out)",
  "data-starting-style:translate-y-8 data-starting-style:opacity-0 data-ending-style:translate-y-8 data-ending-style:opacity-0",
  "sm:data-starting-style:translate-y-0 sm:data-starting-style:scale-97 sm:data-ending-style:translate-y-0 sm:data-ending-style:scale-97");

export function AlertDialogContent({ className, children, classes, ...props }: ComponentProps<typeof BaseAlertDialog.Popup> & {
  classes?: { backdrop: string; viewport: string; popup: string };
}) {
  return <BaseAlertDialog.Portal>
    <BaseAlertDialog.Backdrop className={classes?.backdrop ?? backdrop} />
    <BaseAlertDialog.Viewport className={classes?.viewport ?? viewport}>
      <BaseAlertDialog.Popup className={classes?.popup ?? cn(popup, className as string)} {...props}>{children}</BaseAlertDialog.Popup>
    </BaseAlertDialog.Viewport>
  </BaseAlertDialog.Portal>;
}
