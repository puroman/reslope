import { cva } from "class-variance-authority";
import type { ReactNode } from "react";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { Button } from "./button";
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

/** With `again` it says what did not work, and its button repeats that. */
export function Banner({ title, children, icon, actions, again, tone = again ? "danger" : "neutral", announce = again && "assertive" }: {
  title?: ReactNode;
  children?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  again?: () => void;
  tone?: Tone;
  announce?: "polite" | "assertive";
}) {
  const { t } = useUi();
  return <div className={bannerVariants({ tone })} data-tone={tone}>
    {icon != null && <span className={bannerIconVariants({ tone })} aria-hidden="true">{icon}</span>}
    {/* When less than 224px would be left beside the button, the button goes under the text. "Try again" is short, and so is its sentence. */}
    <div className={cn("min-w-0 flex-[1_1_14rem]", again && "basis-40 self-center")} role={announce === "assertive" ? "alert" : announce ? "status" : undefined}>
      {title != null && <div className="font-medium text-foreground">{title}</div>}
      {children}
    </div>
    {(again || actions != null) && <div className="ms-auto flex gap-2 self-center">{again && <Button size="sm" onClick={again}>{t("Try again")}</Button>}{actions}</div>}
  </div>;
}
