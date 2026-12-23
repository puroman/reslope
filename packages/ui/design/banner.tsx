import { cva } from "class-variance-authority";
import type { ReactNode } from "react";
import type { Tone } from "./chip";

const bannerVariants = cva(
  "ds-banner flex flex-wrap items-start gap-3 rounded-[calc(var(--radius)+2px)] border border-border px-4 py-3 text-start text-base text-(--color-text-secondary) sm:text-sm",
  {
    variants: {
      tone: {
        neutral: "bg-muted",
        success: "bg-success/9 dark:bg-success/16",
        warning: "bg-warning/12 dark:bg-warning/16",
        danger: "bg-destructive/8 dark:bg-destructive/16",
      },
    },
  },
);

const bannerIconVariants = cva("mt-0.5 flex", {
  variants: {
    tone: {
      neutral: "text-muted-foreground",
      success: "text-success",
      warning: "text-warning-foreground",
      danger: "text-destructive",
    },
  },
});

export function Banner({ title, children, icon, actions, tone = "neutral", announce }: {
  title?: ReactNode;
  children?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  tone?: Tone;
  announce?: "polite" | "assertive";
}) {
  return <div className={bannerVariants({ tone })} data-tone={tone}>
    {icon != null && <span className={bannerIconVariants({ tone })} aria-hidden="true">{icon}</span>}
    {/* When less than 224px would be left beside the button, the button goes under the text. */}
    <div className="min-w-0 flex-[1_1_14rem]" role={announce === "assertive" ? "alert" : announce ? "status" : undefined}>
      {title != null && <div className="font-medium text-foreground">{title}</div>}
      {children}
    </div>
    {actions != null && <div className="ms-auto flex gap-2 self-center">{actions}</div>}
  </div>;
}
