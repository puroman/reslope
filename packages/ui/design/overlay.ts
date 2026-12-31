import { cva } from "class-variance-authority";

/** The raised surface of menus, popovers, tooltips and toasts. */
export const overlaySurface = "box-border rounded-xl border border-border bg-(--glass-strong) text-popover-foreground [backdrop-filter:var(--blur)] "
  + "shadow-[0_16px_40px_-18px_--theme(--color-black/40%),0_2px_8px_-2px_--theme(--color-black/8%)] "
  + "dark:shadow-[0_16px_40px_-18px_--theme(--color-black/90%),0_2px_8px_-2px_--theme(--color-black/50%)]";

/** A panel beside or over an artifact, which shines through and lends it its color. The element also has `data-on-canvas`: it is light or dark as the artifact is,
    and its quiet text is stronger, so that it can be read over any color (`panels` in `scripts/design/palette.mjs`). */
export const panelSurface = "bg-(--glass-panel) text-foreground [backdrop-filter:var(--blur-panel)] forced-colors:[backdrop-filter:none]";

/** Makes a raised surface solid, where text behind it would show through. Safari does not blur behind a glass surface inside another one. */
export const opaque = "[--blur:none] [--glass-strong:var(--popover)]";

/** Small text: 13px on phones, 12px above. */
export const smallText = "text-[13px]/[18px] sm:text-xs/4";

/** A popup opened from a dialog sits above it. Placed in the page instead of on the screen, an open one widens the page when a phone is turned. */
export const popupPositioner = { positionMethod: "fixed", className: "z-(--layer-popover) in-[body:has(.ds-dialog[data-open])]:z-(--layer-toast)" } as const;

export const popupVariants = cva(["ds-popover", overlaySurface,
  "max-h-(--available-height) min-w-[min(12.5rem,var(--available-width))] max-w-(--available-width) overflow-auto text-base/6 sm:text-sm/5",
  "origin-(--transform-origin) transition-[opacity,scale] duration-(--duration-base) ease-(--ease-out) data-ending-style:duration-(--duration-fast)",
  "data-starting-style:scale-96 data-starting-style:opacity-0 data-ending-style:scale-96 data-ending-style:opacity-0",
], {
  variants: { content: { menu: "p-1", popover: "ds-popover-content p-3" } },
});
