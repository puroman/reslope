import type { ComponentProps, ReactElement, ReactNode } from "react";
import { TooltipRoot, TooltipTrigger, TooltipContent, TooltipProvider as PrimitiveProvider } from "./tooltip-primitive";
import { Kbd } from "./kbd";
import "./tooltip.css";

const delay = 500;
const classes = { positioner: "ds-tooltip-positioner", popup: "ds-tooltip" };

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
    <TooltipContent side={side} classes={classes}>
      {label}
      {shortcut != null && <Kbd>{shortcut}</Kbd>}
    </TooltipContent>
  </TooltipRoot>;
}
