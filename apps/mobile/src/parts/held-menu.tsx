import { Link } from "expo-router";
import type { ComponentProps, ReactElement } from "react";
import { View, type PressableProps } from "react-native";
import { icons, type IconName } from "./icons";
import { Menu } from "./menu";

export interface HeldMenuProps {
  /** Where a tap leads, as an address. */
  address: string;
  onPress?: () => void;
  /** Short signs beside each other above the items, each with whether it is chosen. One with an icon is a button. */
  signs?: { id: string; title: string; on?: boolean; icon?: IconName }[];
  items: { id: string; title: string; icon: IconName; danger?: boolean }[];
  /** Gets the item's id. */
  onItem: (id: string) => void;
  /** On Android three dots at the lower right open the menu too, or in a `row` at its middle. Leave a space of 40 for them. */
  dots?: boolean | "row";
  /** On both systems a button with three dots at the upper right opens the menu too, and this is its name. Leave a space of 40 for it. */
  button?: string;
  /** One `Pressable` without an `onPress`. It names the items as its accessibility actions: nothing else says that they are there. */
  children: ReactElement<PressableProps>;
}

type SymbolName = ComponentProps<typeof Link.MenuAction>["icon"];

/** The system puts three beside each other, and what follows below each other. */
const rows = <T,>(signs: T[]) => Array.from({ length: Math.ceil(signs.length / 3) }, (_, at) => signs.slice(at * 3, at * 3 + 3));

/** A card with the system's menu for it: touch and hold lifts the card. The router's link adds one interaction to the card
    and draws nothing, so it costs less than SwiftUI's menu, which needs a host around each card. */
export function HeldMenu({ address, onPress, signs = [], items, onItem, button, children }: HeldMenuProps) {
  const card = (
    // The page opens it, not the router.
    <Link href={address as `https:${string}`} asChild role={onPress ? "button" : "none"} onPress={event => { event.preventDefault(); onPress?.(); }}>
      <Link.Trigger>{children}</Link.Trigger>
      <Link.Menu>
        {rows(signs).map(row => <Link.Menu key={row[0]!.id} inline elementSize="medium">{row.map(({ id, title, on, icon }) => <Link.MenuAction key={id} isOn={on} icon={icon && icons[icon] as SymbolName} onPress={() => onItem(id)}>{title}</Link.MenuAction>)}</Link.Menu>)}
        {items.map(({ id, title, icon, danger }) => <Link.MenuAction key={id} destructive={danger} icon={icons[icon] as SymbolName} onPress={() => onItem(id)}>{title}</Link.MenuAction>)}
      </Link.Menu>
    </Link>
  );
  if (!button) return card;
  return (
    <View>
      {card}
      <View className="absolute top-0 right-2"><Menu label={button} icon="more" quiet groups={[...rows(signs).map(items => ({ row: true, items })), { items }].filter(({ items }) => items.length > 0).map(group => ({ ...group, items: group.items.map(item => ({ ...item, onPress: () => onItem(item.id) })) }))} /></View>
    </View>
  );
}
