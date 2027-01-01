// Tooltip primitive: Base UI Tooltip with shadcn's recipe (licenses in NOTICE).
// Opens on hover after a short delay and immediately on keyboard focus, closes on Escape, pointer
// down and scroll, and never on touch. The popup is portalled to <body>, so a trigger keeps its
// place, size and hit area in the toolbar it lives in.
import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { cn } from "../cn";
import { overlaySurface, smallText } from "./overlay";

export const TOOLTIP_DELAY = 450;

const popup = cn("ds-legacy-tooltip", overlaySurface, smallText,
  "max-w-[min(--spacing(70),calc(100vw_-_--spacing(4)))] rounded-md px-2 py-1 font-medium wrap-anywhere",
  "origin-(--transform-origin) transition-[opacity,scale] duration-(--duration-fast) ease-(--ease-out)",
  "data-starting-style:scale-96 data-starting-style:opacity-0 data-ending-style:scale-96 data-ending-style:opacity-0");

export function TooltipProvider({ delay = TOOLTIP_DELAY, ...props }: ComponentProps<typeof BaseTooltip.Provider>) {
  return <BaseTooltip.Provider delay={delay} {...props} />;
}

export const TooltipRoot = BaseTooltip.Root;
export const TooltipTrigger = BaseTooltip.Trigger;

export function TooltipContent({ side = "top", sideOffset = 6, classes, className, children, ...props }:
  ComponentProps<typeof BaseTooltip.Popup> & { side?: "top" | "bottom" | "left" | "right"; sideOffset?: number; classes?: { positioner: string; popup: string } }) {
  return <BaseTooltip.Portal>
    <BaseTooltip.Positioner side={side} sideOffset={sideOffset} collisionPadding={8} className={classes?.positioner ?? "z-(--layer-tooltip)"}>
      <BaseTooltip.Popup className={classes?.popup ?? cn(popup, className as string)} {...props}>{children}</BaseTooltip.Popup>
    </BaseTooltip.Positioner>
  </BaseTooltip.Portal>;
}

export function Tooltip({ label, side, disabled, children }: { label: ReactNode; side?: "top" | "bottom" | "left" | "right"; disabled?: boolean; children: ReactElement }) {
  return <BaseTooltip.Root disabled={disabled}>
    <BaseTooltip.Trigger delay={TOOLTIP_DELAY} render={children} />
    <TooltipContent side={side}>{label}</TooltipContent>
  </BaseTooltip.Root>;
}
