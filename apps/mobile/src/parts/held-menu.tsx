import { Link } from "expo-router";
import type { ComponentProps, ReactElement } from "react";
import type { PressableProps } from "react-native";
import { icons, type IconName } from "./icons";

export interface HeldMenuProps {
  /** Where a tap leads, as an address. */
  address: string;
  onPress: () => void;
  items: { id: string; title: string; icon: IconName }[];
  /** Gets the item's id. */
  onItem: (id: string) => void;
  /** On Android three dots at the lower right open the menu too, or in a `row` at its middle. Leave a space of 40 for them. */
  dots?: boolean | "row";
  /** One `Pressable` without an `onPress`. It names the items as its accessibility actions: nothing else says that they are there. */
  children: ReactElement<PressableProps>;
}

type SymbolName = ComponentProps<typeof Link.MenuAction>["icon"];

/** A card with the system's menu for it: touch and hold lifts the card. The router's link adds one interaction to the card
    and draws nothing, so it costs less than SwiftUI's menu, which needs a host around each card. */
export function HeldMenu({ address, onPress, items, onItem, children }: HeldMenuProps) {
  return (
    // The page opens it, not the router.
    <Link href={address as `https:${string}`} asChild role="button" onPress={event => { event.preventDefault(); onPress(); }}>
      <Link.Trigger>{children}</Link.Trigger>
      <Link.Menu>
        {items.map(({ id, title, icon }) => <Link.MenuAction key={id} icon={icons[icon] as SymbolName} onPress={() => onItem(id)}>{title}</Link.MenuAction>)}
      </Link.Menu>
    </Link>
  );
}
