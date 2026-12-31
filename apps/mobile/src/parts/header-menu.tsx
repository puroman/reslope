import { Stack } from "expo-router";
import type { ComponentProps } from "react";
import { icons, type IconName } from "./icons";
import type { MenuItem } from "./menu";

type ButtonIcon = ComponentProps<typeof Stack.Toolbar.Button>["icon"];

/** A button that opens a menu. */
export interface HeaderMenu {
  icon: IconName;
  label: string;
  items: Items;
  /** A part of its own below the items, and in it a menu for what can be long. */
  also?: { title: string; items: Items; more?: { title: string; icon: IconName; items: Items } };
}
type Items = Pick<MenuItem, "title" | "subtitle" | "icon" | "on" | "disabled" | "onPress">[];

/** The router's own, for the iPhone's glass. Not a component: the toolbar looks at what lies in it. */
export function headerMenu({ icon, label, items, also }: HeaderMenu, ink?: string) {
  const actions = (items: Items) => items.map(({ title, subtitle, icon, on, disabled, onPress }) => <Stack.Toolbar.MenuAction key={title} icon={icon && icons[icon] as ButtonIcon} subtitle={subtitle} isOn={on} disabled={disabled} onPress={onPress}>{title}</Stack.Toolbar.MenuAction>);
  return items.length > 0 && (
    <Stack.Toolbar.Menu key={label} icon={icons[icon] as ButtonIcon} tintColor={ink} accessibilityLabel={label}>
      {also ? <Stack.Toolbar.Menu inline>{actions(items)}</Stack.Toolbar.Menu> : actions(items)}
      {also && (
        <Stack.Toolbar.Menu inline title={also.title}>
          {actions(also.items)}
          {also.more && <Stack.Toolbar.Menu title={also.more.title} icon={icons[also.more.icon] as ButtonIcon}>{actions(also.more.items)}</Stack.Toolbar.Menu>}
        </Stack.Toolbar.Menu>
      )}
    </Stack.Toolbar.Menu>
  );
}
