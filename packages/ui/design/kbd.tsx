import type { ComponentPropsWithRef } from "react";
import { cn } from "../cn";

export function Kbd({ className, ...props }: ComponentPropsWithRef<"kbd">) {
  return <kbd {...props} className={cn(
    "ds-kbd box-border inline-grid min-h-5 min-w-5 place-items-center rounded-sm border border-border bg-transparent px-1 font-sans text-2xs/4 font-medium text-muted-foreground in-[[aria-pressed=true]]:text-(--color-text-secondary)", className)} />;
}
