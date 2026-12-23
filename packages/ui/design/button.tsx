import type { ComponentProps, ComponentPropsWithRef } from "react";
import { Pressable } from "./pressable";
import type { UiLink } from "../runtime";
import "./button.css";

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
};
export function Button({ variant = "secondary", size = "md", pressed, iconOnly, compactTouch, className, ...props }: ButtonProps) {
  return <Pressable aria-pressed={pressed} {...props}
    className={className ? `ds-button ${className}` : "ds-button"}
    data-variant={variant} data-size={size} data-icon-only={iconOnly || undefined} data-compact-touch={compactTouch || undefined} />;
}

export function ButtonLink({ component, variant = "secondary", size = "md", iconOnly, className, ...props }:
  ComponentPropsWithRef<"a"> & Appearance & { component?: UiLink; href: string }) {
  const Link = component ?? "a";
  return <Link {...props} className={className ? `ds-pressable ds-button ${className}` : "ds-pressable ds-button"}
    data-variant={variant} data-size={size} data-icon-only={iconOnly || undefined} />;
}
