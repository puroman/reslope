import { cn } from "@reslope/ui/cn";
import { cva } from "class-variance-authority";
import type { ComponentPropsWithRef } from "react";

const panelVariants = cva("ds-panel min-w-0 rounded-xl border border-border p-4 text-base text-foreground sm:text-sm", {
  variants: {
    appearance: {
      solid: "bg-background shadow-(--shadow-xs)",
      glass: "bg-(--glass) shadow-(--shadow-md) backdrop-filter-(--blur) forced-colors:backdrop-filter-none",
    },
  },
});

export function Panel({ className, appearance, ...props }: ComponentPropsWithRef<"section"> & { appearance?: "glass" }) {
  return <section {...props} data-appearance={appearance} className={cn(panelVariants({ appearance: appearance ?? "solid" }), className)} />;
}
