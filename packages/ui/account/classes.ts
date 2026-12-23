import { cn } from "../cn";
import { focusRing, smallText } from "../design/control-classes";

/* Class lists that the account, administration, workspace and guide screens repeat. */

export const code = "font-mono text-[13px]/5 wrap-anywhere sm:text-xs/4.5";
export const small = cn(smallText, "font-normal text-muted-foreground");
/** A second, quieter line in a table cell. */
export const subLine = cn(small, "block");
export const note = cn(small, "m-0");
export const errorText = cn(smallText, "m-0 text-destructive");

/** One column that never grows past its parent. */
export const column = "grid min-w-0 grid-cols-[minmax(0,1fr)] content-start";
/** A form inside a dialog. */
export const dialogForm = cn(column, "gap-3");
export const pager = cn(smallText, "admin-pager flex items-center justify-end gap-3 text-(--color-text-secondary)");
export const rowActions = "flex items-center justify-end gap-2";
/** Around a Banner with much text: on a phone its button goes under the text instead of squeezing it. */
export const bannerFrame = "max-sm:[&>.ds-banner:has(button)>:first-child]:basis-full";
/** A label beside its checkbox or select in a toolbar. */
export const inlineLabel = "inline-flex items-center gap-2 text-base/6 font-normal sm:text-sm/5";

/** A row of buttons of which one is on, drawn like Segmented. They stay buttons or tabs of their own. */
export const segments = "rounded-lg bg-accent p-0.5";
export const segment = cn(focusRing,
  "box-border inline-flex min-h-9 items-center justify-center gap-1 rounded-md px-2 font-sans text-[13px]/[18px] font-medium text-(--color-text-secondary) hover:text-foreground sm:min-h-6 sm:text-xs/4",
  "aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs dark:aria-pressed:bg-input",
  "aria-selected:bg-card aria-selected:text-foreground aria-selected:shadow-xs dark:aria-selected:bg-input");
