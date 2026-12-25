import { Menu as BaseMenu } from "@base-ui/react/menu";
import { cva } from "class-variance-authority";
import { Check, ChevronRight } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { Kbd } from "./kbd";
import { cn } from "../cn";
import { popupPositioner, popupVariants, smallText } from "./overlay";
import { focusRing } from "./control-classes";
import type { PopoverPlacement } from "./popover";

// Rows touch each other and the popup clips, so the ring of the keyboard stays inside the row.
// The highlight tints the glass instead of using the opaque accent, which disappears over a bright page in dark.
const itemVariants = cva(["box-border flex min-h-9 cursor-pointer items-center gap-2 rounded-lg px-2 text-base/6 no-underline sm:min-h-7.5 sm:text-sm/5 pointer-coarse:min-h-11",
  focusRing, "focus-visible:-outline-offset-2 data-highlighted:bg-foreground/8 data-popup-open:bg-foreground/8 data-disabled:cursor-not-allowed data-disabled:opacity-64",
  "forced-colors:data-highlighted:outline-1! forced-colors:data-highlighted:-outline-offset-1! forced-colors:data-highlighted:outline-solid!",
], {
  variants: {
    tone: { danger: "text-destructive!" },
    rich: { true: "items-start py-2" },
  },
});
const trailing = "ms-auto inline-flex shrink-0 text-muted-foreground data-unchecked:invisible";

export function Menu({ trigger, children, side = "bottom", align = "start", sideOffset = 6, alignOffset, anchor, className, ...props }:
  Pick<BaseMenu.Root.Props, "open" | "defaultOpen" | "onOpenChange" | "modal"> &
  Pick<BaseMenu.Positioner.Props, "anchor"> & PopoverPlacement & { trigger: ReactElement; children: ReactNode; className?: string }) {
  return <BaseMenu.Root {...props}>
    <BaseMenu.Trigger render={trigger} />
    <BaseMenu.Portal>
      <BaseMenu.Positioner className={popupPositioner} anchor={anchor} side={side} align={align}
        sideOffset={sideOffset} alignOffset={alignOffset}>
        <BaseMenu.Popup className={popupVariants({ content: "menu", className })}>{children}</BaseMenu.Popup>
      </BaseMenu.Positioner>
    </BaseMenu.Portal>
  </BaseMenu.Root>;
}

type ItemContent = {
  label: string;
  description?: ReactNode;
  icon?: ReactNode;
  shortcut?: ReactNode;
  tone?: "danger";
};

function MenuItemContent({ label, description, icon, shortcut, tone }: ItemContent) {
  return <>
    {icon != null && <span aria-hidden="true" className={cn("inline-flex shrink-0", tone !== "danger" && "text-muted-foreground")}>{icon}</span>}
    <span className="grid flex-1 gap-0.5">{label}
      {description != null && <span className={cn(smallText, "text-muted-foreground")}>{description}</span>}
    </span>
    {shortcut != null && <Kbd aria-hidden="true">{shortcut}</Kbd>}
  </>;
}

export function MenuItem({ label, description, icon, shortcut, tone, ...props }:
  Pick<BaseMenu.Item.Props, "disabled" | "onClick" | "closeOnClick"> & ItemContent) {
  return <BaseMenu.Item {...props} className={itemVariants({ tone, rich: description != null })} label={label}>
    <MenuItemContent {...{ label, description, icon, shortcut, tone }} />
  </BaseMenu.Item>;
}

export function MenuLinkItem({ label, description, icon, shortcut, tone, render, ...props }:
  Pick<BaseMenu.LinkItem.Props, "href" | "onClick" | "closeOnClick"> & ItemContent & { render?: ReactElement }) {
  return <BaseMenu.LinkItem {...props} render={render} className={itemVariants({ tone, rich: description != null })} label={label}>
    <MenuItemContent {...{ label, description, icon, shortcut, tone }} />
  </BaseMenu.LinkItem>;
}

export function MenuSubmenu({ label, icon, children }: { label: string; icon?: ReactNode; children: ReactNode }) {
  return <BaseMenu.SubmenuRoot>
    <BaseMenu.SubmenuTrigger className={itemVariants()} label={label}>
      <MenuItemContent label={label} icon={icon} />
      <ChevronRight aria-hidden="true" className={trailing} />
    </BaseMenu.SubmenuTrigger>
    <BaseMenu.Portal>
      <BaseMenu.Positioner className={popupPositioner} side="right" align="start" sideOffset={4}>
        <BaseMenu.Popup className={popupVariants({ content: "menu" })}>{children}</BaseMenu.Popup>
      </BaseMenu.Positioner>
    </BaseMenu.Portal>
  </BaseMenu.SubmenuRoot>;
}

export function MenuGroup({ label, children }: { label: string; children: ReactNode }) {
  return <BaseMenu.Group>
    <BaseMenu.GroupLabel className={cn(smallText, "px-2 pt-2 pb-1 text-(--color-text-secondary)")}>{label}</BaseMenu.GroupLabel>
    {children}
  </BaseMenu.Group>;
}

export const MenuRadioGroup = BaseMenu.RadioGroup;

export function MenuRadioItem({ label, description, icon, shortcut, tone, ...props }:
  Pick<BaseMenu.RadioItem.Props, "disabled" | "value" | "closeOnClick"> & ItemContent) {
  return <BaseMenu.RadioItem {...props} className={itemVariants({ tone, rich: description != null })} label={label}>
    <MenuItemContent {...{ label, description, icon, shortcut, tone }} />
    <BaseMenu.RadioItemIndicator className={trailing} keepMounted>
      <Check size={14} aria-hidden="true" />
    </BaseMenu.RadioItemIndicator>
  </BaseMenu.RadioItem>;
}

export function Separator() {
  return <BaseMenu.Separator className="-mx-1 my-1 h-px bg-border" />;
}
