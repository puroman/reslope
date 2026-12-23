/* Class lists that several controls share. */

/** The focus ring of everything that is pressed rather than typed into. */
export const focusRing = "outline-ring focus-visible:outline-2 focus-visible:outline-offset-1";

/** Under a finger a small control answers in a 44px square around its middle. The element has to be positioned. */
export const touchArea = "pointer-coarse:before:absolute pointer-coarse:before:top-1/2 pointer-coarse:before:left-1/2 pointer-coarse:before:size-full pointer-coarse:before:min-h-11 pointer-coarse:before:min-w-11 pointer-coarse:before:-translate-1/2";

/** The same for a link that stands alone. */
export const touchLink = `relative ${touchArea}`;

/** Label and hint size: 13px on a phone, 12px above. */
export const smallText = "font-sans text-[13px]/[18px] sm:text-xs/4";

/** The frame of Input, Textarea and Select. The halo is an outline, so a wrapper that draws its own can turn it off. */
export const controlFrame = [
  "ds-control box-border min-h-9 w-full appearance-none rounded-lg border border-(--color-border-strong) bg-background px-3 py-0 font-sans text-base/6 text-foreground sm:min-h-8 sm:text-sm/5",
  "inset-shadow-[0_1px_--theme(--color-black/4%)] dark:bg-input/32 dark:inset-shadow-[0_1px_--theme(--color-white/6%)]",
  "transition-[border-color] duration-(--duration-instant) ease-linear placeholder:text-muted-foreground placeholder:opacity-100",
  "outline-brand/45 hover:border-foreground/64 focus:border-ring focus:outline-3 focus:outline-offset-0",
  "disabled:cursor-not-allowed disabled:border-input disabled:text-(--color-text-disabled) disabled:opacity-100",
  "aria-invalid:border-destructive aria-invalid:outline-destructive/64",
];

/** Checkbox and Switch are native inputs drawn by hand. Inside a label the label is the touch target,
    and a larger area would cover the control next to it. */
export const toggleBase = [
  "relative m-0 flex-none cursor-pointer appearance-none disabled:cursor-not-allowed disabled:opacity-64 in-[label]:before:hidden forced-colors:appearance-auto forced-colors:after:content-none",
  focusRing, touchArea,
];
