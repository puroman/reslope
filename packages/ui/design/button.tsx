import { cva } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import type { ComponentProps, ComponentPropsWithRef } from "react";
import { cn } from "../cn";
import { focusRing, touchArea } from "./control-classes";
import type { Pressable } from "./pressable";
import type { UiLink } from "../runtime";

type Appearance = {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "glass" | "menu";
  size?: "xs" | "sm" | "md" | "lg";
} & (
  | { iconOnly?: false }
  | { iconOnly: true; "aria-label": string }
  | { iconOnly: true; "aria-labelledby": string }
);

type ButtonProps = ComponentProps<typeof Pressable> & Appearance & {
  pressed?: boolean;
  compactTouch?: boolean;
  /** At work: the spinner takes the place of the label, and the button keeps its width. */
  busy?: boolean;
};

/* The recipes follow T3 Code (licenses/t3code.txt). Heights are minimums, so a caller can let the label wrap. */
const buttonVariants = cva([
  "relative box-border inline-flex cursor-pointer appearance-none items-center justify-center rounded-lg border border-transparent bg-transparent font-sans text-base/6 font-medium whitespace-nowrap no-underline select-none sm:text-sm/5 [&>svg]:flex-none",
  "[transition:background-color_var(--duration-instant),border-color_var(--duration-instant),box-shadow_var(--duration-instant),scale_var(--duration-fast)_var(--ease-out)]",
  "active:enabled:scale-97 motion-reduce:active:enabled:scale-100 disabled:cursor-not-allowed disabled:opacity-64",
  focusRing,
], {
  variants: {
    size: {
      xs: "min-h-7 gap-1 rounded-md px-(--control-pad-xs) text-note sm:min-h-6 sm:text-xs/4",
      sm: "min-h-8 gap-1.5 px-(--control-pad-sm) sm:min-h-7",
      md: "min-h-9 gap-2 px-(--control-pad-md) sm:min-h-8",
      lg: "min-h-10 gap-2 px-(--control-pad-lg) sm:min-h-9",
    },
    variant: {
      primary: "bg-primary text-primary-foreground shadow-xs not-disabled:inset-shadow-[0_1px_--theme(--color-white/16%)] hover:bg-primary/90 active:shadow-none active:inset-shadow-[0_1px_--theme(--color-black/12%)]",
      secondary: "border-input bg-card text-foreground shadow-xs hover:bg-accent dark:bg-input/32 dark:shadow-none dark:inset-shadow-[0_1px_--theme(--color-white/6%)] dark:hover:bg-input/64",
      ghost: "text-foreground hover:bg-accent",
      danger: "bg-destructive text-destructive-foreground shadow-xs not-disabled:inset-shadow-[0_1px_--theme(--color-white/16%)] hover:bg-destructive/90 active:shadow-none active:inset-shadow-[0_1px_--theme(--color-black/12%)] disabled:bg-destructive/8 disabled:text-destructive disabled:opacity-100 disabled:shadow-none dark:disabled:bg-destructive/16",
      glass: "rounded-full border-input bg-(--glass-strong) text-(--color-text-secondary) shadow-sm [backdrop-filter:var(--blur)] hover:text-foreground",
      /* Rows touch each other, so under a finger the row itself is 44px, and the ring stays inside it. */
      menu: "min-h-11 w-full justify-start gap-2 rounded-lg px-2 text-base/6 sm:min-h-8 sm:text-sm/5 pointer-coarse:min-h-11 focus-visible:-outline-offset-2 text-start font-normal wrap-anywhere whitespace-normal text-foreground hover:bg-accent active:enabled:scale-100 aria-[current=true]:bg-accent [&>svg]:text-(--color-text-secondary)",
    },
    iconOnly: { true: "flex-none px-0", false: "" },
  },
  compoundVariants: [
    /* The icon of a labelled button is quieter than the label, until the button is on and takes a color of its own. */
    { variant: "ghost", iconOnly: false, class: "[&:not([aria-pressed=true],[aria-expanded=true])>svg]:text-(--color-text-secondary)" },
    { variant: "ghost", iconOnly: true, class: "text-(--color-text-secondary) hover:text-foreground" },
    { iconOnly: true, size: "xs", class: "w-7 sm:w-6" },
    { iconOnly: true, size: "sm", class: "w-8 sm:w-7" },
    { iconOnly: true, size: "md", class: "w-9 sm:w-8" },
    { iconOnly: true, size: "lg", class: "w-10 sm:w-9" },
  ],
});

function buttonClass({ variant = "secondary", size = "md", iconOnly = false }: Pick<Appearance, "variant" | "size" | "iconOnly">, className?: string) {
  return cn("ds-pressable ds-button", variant !== "menu" && touchArea, buttonVariants({ variant, size, iconOnly }),
    "aria-pressed:bg-(--color-bg-active) aria-pressed:text-foreground dark:aria-pressed:bg-(--color-bg-active)", className);
}

export function Button({ variant = "secondary", size = "md", pressed, iconOnly, compactTouch, busy, className, type = "button", children, ...props }: ButtonProps) {
  return <button aria-pressed={pressed} aria-busy={busy || undefined} {...props} type={type}
    className={buttonClass({ variant, size, iconOnly }, className)}
    data-variant={variant} data-size={size} data-icon-only={iconOnly || undefined} data-compact-touch={compactTouch || undefined}>
    {busy ? <>
      <span className="inline-flex items-center gap-[inherit] opacity-0">{children}</span>
      <span className="absolute inset-0 grid place-items-center"><Loader2 className="spin" size={16} aria-hidden="true" /></span>
    </> : children}
  </button>;
}

export function ButtonLink({ component, variant = "secondary", size = "md", iconOnly, className, ...props }:
  ComponentPropsWithRef<"a"> & Appearance & { component?: UiLink; href: string }) {
  const Link = component ?? "a";
  return <Link {...props} className={buttonClass({ variant, size, iconOnly }, className)}
    data-variant={variant} data-size={size} data-icon-only={iconOnly || undefined} />;
}
