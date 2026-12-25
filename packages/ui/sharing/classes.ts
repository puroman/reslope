import { cn } from "../cn";
import { focusRing, smallText } from "../design/control-classes";

/* Class lists that several sharing screens repeat. Tailwind's reset is off, so each one brings its own. */

/** One column that never grows past its parent, so a long address is cut instead of widening the sheet. */
export const stack = "grid min-w-0 grid-cols-[minmax(0,1fr)] content-start";
export const fieldset = cn(stack, "m-0 border-0 p-0");

export const small = cn(smallText, "text-(--color-text-secondary)");
export const hint = cn(small, "m-0");
export const successText = cn(smallText, "m-0 text-success");

/** Over the text of a dialog, a menu is not see-through. */
export const opaque = "[--blur:none] [--glass-strong:var(--popover)]";

/** The heading of a <details>. A chevron inside turns when it opens. */
export const disclosure = cn(focusRing,
  "flex min-h-9 cursor-pointer list-none items-center justify-between gap-2 rounded-lg sm:min-h-8 pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden",
  "[&_svg]:flex-none [&_svg]:text-(--color-text-secondary) [&_svg]:transition-[rotate] [&_svg]:duration-(--duration-fast) [&_svg]:ease-(--ease-out) [details[open]>&_svg]:rotate-180");
