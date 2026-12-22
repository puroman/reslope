import { Menu as BaseMenu } from "@base-ui/react/menu";
import { Check, ChevronRight } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { Kbd } from "./kbd";
import type { PopoverPlacement } from "./popover";
import "./popover.css";
import "./menu.css";

export function Menu({ trigger, children, side = "bottom", align = "start", sideOffset = 6, alignOffset, ...props }:
  Pick<BaseMenu.Root.Props, "open" | "defaultOpen" | "onOpenChange" | "modal"> &
  PopoverPlacement & { trigger: ReactElement; children: ReactNode }) {
  return <BaseMenu.Root {...props}>
    <BaseMenu.Trigger render={trigger} />
    <BaseMenu.Portal>
      <BaseMenu.Positioner className="ds-popover-positioner" side={side} align={align}
        sideOffset={sideOffset} alignOffset={alignOffset}>
        <BaseMenu.Popup className="ds-popover">{children}</BaseMenu.Popup>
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

function MenuItemContent({ label, description, icon, shortcut }: ItemContent) {
  return <>
    {icon != null && <span aria-hidden="true" className="ds-menu-icon">{icon}</span>}
    <span className="ds-menu-copy">{label}
      {description != null && <span className="ds-menu-description">{description}</span>}
    </span>
    {shortcut != null && <Kbd aria-hidden="true">{shortcut}</Kbd>}
  </>;
}

export function MenuItem({ label, description, icon, shortcut, tone, ...props }:
  Pick<BaseMenu.Item.Props, "disabled" | "onClick" | "closeOnClick"> & ItemContent) {
  return <BaseMenu.Item {...props} className="ds-menu-item" label={label} data-tone={tone}
    data-rich={description != null || undefined}>
    <MenuItemContent {...{ label, description, icon, shortcut }} />
  </BaseMenu.Item>;
}

export function MenuLinkItem({ label, description, icon, shortcut, tone, render, ...props }:
  Pick<BaseMenu.LinkItem.Props, "href" | "onClick" | "closeOnClick"> & ItemContent & { render?: ReactElement }) {
  return <BaseMenu.LinkItem {...props} render={render} className="ds-menu-item" label={label} data-tone={tone}
    data-rich={description != null || undefined}>
    <MenuItemContent {...{ label, description, icon, shortcut }} />
  </BaseMenu.LinkItem>;
}

export function MenuSubmenu({ label, icon, children }: { label: string; icon?: ReactNode; children: ReactNode }) {
  return <BaseMenu.SubmenuRoot>
    <BaseMenu.SubmenuTrigger className="ds-menu-item" label={label}>
      <MenuItemContent label={label} icon={icon} />
      <ChevronRight aria-hidden="true" className="ds-menu-check" />
    </BaseMenu.SubmenuTrigger>
    <BaseMenu.Portal>
      <BaseMenu.Positioner className="ds-popover-positioner" side="right" align="start" sideOffset={4}>
        <BaseMenu.Popup className="ds-popover">{children}</BaseMenu.Popup>
      </BaseMenu.Positioner>
    </BaseMenu.Portal>
  </BaseMenu.SubmenuRoot>;
}

export function MenuGroup({ label, children }: { label: string; children: ReactNode }) {
  return <BaseMenu.Group>
    <BaseMenu.GroupLabel className="ds-menu-group-label">{label}</BaseMenu.GroupLabel>
    {children}
  </BaseMenu.Group>;
}

export const MenuRadioGroup = BaseMenu.RadioGroup;

export function MenuRadioItem({ label, description, icon, shortcut, tone, ...props }:
  Pick<BaseMenu.RadioItem.Props, "disabled" | "value" | "closeOnClick"> & ItemContent) {
  return <BaseMenu.RadioItem {...props} className="ds-menu-item" label={label} data-tone={tone}
    data-rich={description != null || undefined}>
    <MenuItemContent {...{ label, description, icon, shortcut }} />
    <BaseMenu.RadioItemIndicator className="ds-menu-check" keepMounted>
      <Check size={14} aria-hidden="true" />
    </BaseMenu.RadioItemIndicator>
  </BaseMenu.RadioItem>;
}

export function Separator() {
  return <BaseMenu.Separator className="ds-separator" />;
}
