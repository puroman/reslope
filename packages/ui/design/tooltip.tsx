import type { ComponentProps, ReactElement, ReactNode } from "react";
import { TooltipRoot, TooltipTrigger, TooltipContent, TooltipProvider as PrimitiveProvider } from "./tooltip-primitive";
import { Kbd } from "./kbd";

const delay = 500;

export function TooltipProvider({ children }: { children: ReactNode }) {
  return <PrimitiveProvider delay={delay}>{children}</PrimitiveProvider>;
}

export function Tooltip({ children, label, shortcut, side, disabled }: {
  children: ReactElement;
  label: ReactNode;
  shortcut?: ReactNode;
  side?: ComponentProps<typeof TooltipContent>["side"];
  disabled?: boolean;
}) {
  return <TooltipRoot disabled={disabled}>
    <TooltipTrigger render={children} delay={delay} />
    <TooltipContent side={side} className="ds-tooltip pointer-events-none flex max-w-(--available-width) items-center gap-2">
      {label}
      {shortcut != null && <Kbd className="pointer-coarse:hidden!">{shortcut}</Kbd>}
    </TooltipContent>
  </TooltipRoot>;
}
