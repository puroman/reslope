import { cn } from "@reslope/ui/cn";
import { cva } from "class-variance-authority";
import type { ComponentPropsWithRef } from "react";

export type Tone = "neutral" | "success" | "warning" | "danger";

const chipVariants = cva(
  "ds-chip inline-flex min-h-5 items-center gap-1 rounded-md px-1.5 text-[13px]/[18px] font-normal whitespace-nowrap sm:text-xs",
  {
    variants: {
      tone: {
        // A chip that is a link's whole content answers the pointer like the link.
        neutral: "bg-accent text-(--color-text-secondary) [:is(a:hover,a:focus-visible)>&]:bg-(--color-bg-active) [:is(a:hover,a:focus-visible)>&]:text-foreground",
        success: "bg-success/9 text-success dark:bg-success/16",
        warning: "bg-warning/12 text-warning-foreground dark:bg-warning/16",
        danger: "bg-destructive/8 text-destructive dark:bg-destructive/16",
      },
    },
  },
);

export function Chip({ tone = "neutral", className, ...props }: ComponentPropsWithRef<"span"> & { tone?: Tone }) {
  return <span {...props} data-tone={tone} className={cn(chipVariants({ tone }), className)} />;
}
