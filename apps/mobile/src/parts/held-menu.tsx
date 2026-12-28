import { Link } from "expo-router";
import type { ComponentProps, ReactElement } from "react";
import { View, type PressableProps } from "react-native";
import { icons, type IconName } from "./icons";
import { Menu } from "./menu";

export interface HeldMenuProps {
  /** Where a tap leads, as an address. */
  address: string;
  onPress?: () => void;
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

/** A card with the system's menu for it: touch and hold lifts the card. The router's link adds one interaction to the card
    and draws nothing, so it costs less than SwiftUI's menu, which needs a host around each card. */
export function HeldMenu({ address, onPress, items, onItem, button, children }: HeldMenuProps) {
  const card = (
    // The page opens it, not the router.
    <Link href={address as `https:${string}`} asChild role={onPress ? "button" : "none"} onPress={event => { event.preventDefault(); onPress?.(); }}>
      <Link.Trigger>{children}</Link.Trigger>
      <Link.Menu>
        {items.map(({ id, title, icon, danger }) => <Link.MenuAction key={id} destructive={danger} icon={icons[icon] as SymbolName} onPress={() => onItem(id)}>{title}</Link.MenuAction>)}
      </Link.Menu>
    </Link>
  );
  if (!button) return card;
  return (
    <View>
      {card}
      <View className="absolute top-0 right-2"><Menu label={button} icon="more" quiet groups={[{ items: items.map(item => ({ ...item, onPress: () => onItem(item.id) })) }]} /></View>
    </View>
  );
}
