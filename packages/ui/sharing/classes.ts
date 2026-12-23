import { cn } from "../cn";
import { focusRing, smallText, toggleBase } from "../design/control-classes";

/* Class lists that several sharing screens repeat. Tailwind's reset is off, so each one brings its own. */

/** One column that never grows past its parent, so a long address is cut instead of widening the sheet. */
export const stack = "grid min-w-0 grid-cols-[minmax(0,1fr)] content-start";
export const list = cn(stack, "m-0 list-none gap-2 p-0");
export const fieldset = cn(stack, "m-0 border-0 p-0");

export const small = cn(smallText, "text-(--color-text-secondary)");
export const hint = cn(small, "m-0");
export const errorText = cn(smallText, "m-0 text-destructive");
export const successText = cn(smallText, "m-0 text-success");

export const sectionHeading = cn(small, "m-0 flex items-center gap-2 font-medium");

/** A quiet box inside a dialog, on the surface of a neutral Banner. */
export const box = "m-0 rounded-[calc(var(--radius)+2px)] border border-border bg-muted p-3";
/** A setting on the left, its value on the right. */
export const pair = "flex flex-wrap items-baseline justify-between gap-2";

/** The heading of a <details>. A chevron inside turns when it opens. */
export const disclosure = cn(focusRing,
  "flex min-h-9 cursor-pointer list-none items-center justify-between gap-2 rounded-lg sm:min-h-8 pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden",
  "[&_svg]:flex-none [&_svg]:text-(--color-text-secondary) [&_svg]:transition-[rotate] [&_svg]:duration-(--duration-fast) [&_svg]:ease-(--ease-out) [details[open]>&_svg]:rotate-180");

/** Turns an Input of type radio into the drawn radio of ChoiceItem. */
export const radio = cn(toggleBase,
  "inline-grid size-4.5 min-h-0 place-items-center rounded-full border-(--color-border-strong) bg-card p-0 focus:outline-0 focus-visible:outline-2 focus-visible:outline-offset-1 inset-shadow-[0_1px_--theme(--color-black/4%)] sm:size-4 sm:min-h-0 pointer-coarse:min-h-0 dark:bg-card dark:inset-shadow-[0_1px_--theme(--color-white/6%)]",
  "checked:border-primary checked:bg-primary dark:checked:bg-primary checked:after:size-1.5 checked:after:rounded-full checked:after:bg-primary-foreground");
