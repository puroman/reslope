/* Class lists that several controls share. */

/** The focus ring of everything that is pressed rather than typed into. */
export const focusRing = "outline-ring focus-visible:outline-2 focus-visible:outline-offset-1";

/** On a phone a small control answers in a 44px square around its middle. The element has to be positioned. */
export const touchArea = "max-sm:before:absolute max-sm:before:top-1/2 max-sm:before:left-1/2 max-sm:before:size-full max-sm:before:min-h-11 max-sm:before:min-w-11 max-sm:before:-translate-1/2";

/** Label and hint size: 13px on a phone, 12px above. */
export const smallText = "font-sans text-[13px]/[18px] sm:text-xs/4";

/** The frame of Input, Textarea and Select. The halo is an outline, so a wrapper that draws its own can turn it off. */
export const controlFrame = [
  "ds-control box-border min-h-9 w-full appearance-none rounded-lg border border-input bg-background px-3 py-0 font-sans text-base/6 text-foreground sm:min-h-8 sm:text-sm/5",
  "inset-shadow-[0_1px_--theme(--color-black/4%)] dark:bg-input/32 dark:inset-shadow-[0_1px_--theme(--color-white/6%)]",
  "transition-[border-color] duration-(--duration-instant) ease-linear placeholder:text-muted-foreground placeholder:opacity-100",
  "outline-brand/45 hover:border-foreground/24 focus:border-ring focus:outline-3 focus:outline-offset-0",
  "disabled:cursor-not-allowed disabled:border-input disabled:text-(--color-text-disabled)",
  "aria-invalid:border-destructive aria-invalid:outline-destructive/24",
];

/** Checkbox and Switch are native inputs drawn by hand. Inside a label the label is the touch target,
    and a larger area would cover the control next to it. */
export const toggleBase = [
  "relative m-0 flex-none cursor-pointer appearance-none disabled:cursor-not-allowed disabled:opacity-64 in-[label]:before:hidden forced-colors:appearance-auto forced-colors:after:content-none",
  focusRing, touchArea,
];
