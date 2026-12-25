import { Button, Host, HStack, Image, Menu, Overlay, Text } from "@expo/ui/swift-ui";
import { accessibilityHidden, accessibilityLabel, background, buttonStyle, contentShape, font, foregroundStyle, frame, glassEffect, menuOrder, offset, shapes } from "@expo/ui/swift-ui/modifiers";
import type { ComponentProps } from "react";
import { Platform } from "react-native";
import { useColors } from "@/theme";
import { icons, type IconName } from "./icons";
import { MenuItems, type MenuGroup } from "./menu";

export type FloatingAction = {
  icon: IconName;
  /** What it says to a screen reader, with the number on the badge. */
  label: string;
  badge?: number;
} & (
  | { onPress: () => void; menu?: undefined }
  /** It opens a menu. */
  | { menu: MenuGroup[]; onPress?: undefined }
);

type SymbolName = ComponentProps<typeof Image>["systemName"];
/** iPhone only: whether the page behind is light or dark, if that does not follow the phone. Glass and icons follow it. */
export type PageBehind = "light" | "dark";

export interface FloatingProps {
  actions: FloatingAction[];
  page?: PageBehind;
  /** Android only: a menu has opened or closed. An iPhone does not tell, and its menu takes the capsule's place by itself. */
  onMenu?: (open: boolean) => void;
}

const glass = Number.parseInt(String(Platform.Version), 10) >= 26;

function useSurface(page?: PageBehind) {
  const colors = useColors();
  return glass
    // Dark glass alone is too light for its white icons where a dark page has a light part.
    ? [glassEffect({ glass: { variant: "regular", interactive: true, ...(page === "dark" && { tint: "#1c1c1eb3" }) }, shape: "capsule" })]
    : [foregroundStyle(colors.foreground), background(colors.card, shapes.capsule())];
}

const symbolOf = (icon: IconName, size: ReturnType<typeof frame>) =>
  <Image systemName={icons[icon] as SymbolName} modifiers={[font({ size: 20, weight: "medium" }), size, contentShape(shapes.rectangle())]} />;

/** Several buttons in one capsule that floats over a page. The page below does not move for it. */
export function Floating({ actions, page }: FloatingProps) {
  const colors = useColors(), surface = useSurface(page), size = frame({ width: 58, height: 50 });
  return (
    <Host matchContents colorScheme={page}>
      <HStack spacing={0} modifiers={surface}>
        {actions.map(action => {
          const { icon, label, badge, menu } = action;
          const modifiers = [buttonStyle("plain"), accessibilityLabel(label)];
          const symbol = (
            <Overlay alignment="center" modifiers={[contentShape(shapes.rectangle())]}>
              {symbolOf(icon, size)}
              {badge ? (
                <Overlay.Content>
                  <Text modifiers={[
                    font({ size: 11, weight: "semibold" }), foregroundStyle(colors["on-avatar"]), frame({ minWidth: 18, minHeight: 18 }),
                    background(colors["avatar-2"], shapes.capsule()), offset({ x: 13, y: -12 }), accessibilityHidden(true),
                  ]}>{String(badge)}</Text>
                </Overlay.Content>
              ) : null}
            </Overlay>
          );
          return menu
            ? <Menu key={icon} label={symbol} modifiers={[...modifiers, menuOrder("fixed")]}><MenuItems groups={menu} /></Menu>
            : <Button key={icon} onPress={action.onPress} modifiers={modifiers}>{symbol}</Button>;
        })}
      </HStack>
    </Host>
  );
}

/** What a round button looks like. `Round` makes it one. */
export const Face = ({ icon, page }: { icon: IconName; page?: PageBehind }) => (
  <Host colorScheme={page} style={{ width: 44, height: 44 }}><HStack modifiers={useSurface(page)}>{symbolOf(icon, frame({ width: 44, height: 44 }))}</HStack></Host>
);
