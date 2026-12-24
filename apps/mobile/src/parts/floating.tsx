import { Button, Host, HStack, Image, Overlay, Text } from "@expo/ui/swift-ui";
import { accessibilityHidden, accessibilityLabel, background, buttonStyle, contentShape, font, foregroundStyle, frame, glassEffect, offset, shapes } from "@expo/ui/swift-ui/modifiers";
import type { ComponentProps } from "react";
import { Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useColors } from "@/theme";
import { icons, type IconName } from "./icons";

export interface FloatingAction {
  icon: IconName;
  /** What it says to a screen reader, with the number on the badge. */
  label: string;
  badge?: number;
  onPress: () => void;
}

type SymbolName = ComponentProps<typeof Image>["systemName"];

export interface FloatingProps {
  actions: FloatingAction[];
  /** In the corner where the way back is, or in the middle at the bottom. */
  at: "top" | "bottom";
  /** iPhone only: whether the page behind is light or dark, if that does not follow the phone. Glass and icons follow it. */
  page?: "light" | "dark";
}

/** Buttons that float over a page: one is round, several share a capsule. The page below does not move for them. */
export function Floating({ actions, at, page }: FloatingProps) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const glass = Number.parseInt(String(Platform.Version), 10) >= 26;
  const surface = glass
    ? [glassEffect({ glass: { variant: "regular", interactive: true }, shape: "capsule" })]
    : [foregroundStyle(colors.foreground), background(colors.card, shapes.capsule())];
  const size = actions.length > 1 ? frame({ width: 58, height: 50 }) : frame({ width: 44, height: 44 });
  return (
    <Host matchContents colorScheme={page} style={[{ position: "absolute" }, at === "top" ? { top: insets.top, left: 16 } : { bottom: Math.max(insets.bottom, 16), alignSelf: "center" }]}>
      <HStack spacing={0} modifiers={surface}>
        {actions.map(({ icon, label, badge, onPress }) => (
          <Button key={icon} onPress={onPress} modifiers={[buttonStyle("plain"), accessibilityLabel(label)]}>
            <Overlay alignment="center" modifiers={[contentShape(shapes.rectangle())]}>
              <Image systemName={icons[icon] as SymbolName} modifiers={[font({ size: 20, weight: "medium" }), size, contentShape(shapes.rectangle())]} />
              {badge ? (
                <Overlay.Content>
                  <Text modifiers={[
                    font({ size: 11, weight: "semibold" }), foregroundStyle(colors["on-avatar"]), frame({ minWidth: 18, minHeight: 18 }),
                    background(colors["avatar-2"], shapes.capsule()), offset({ x: 13, y: -12 }), accessibilityHidden(true),
                  ]}>{String(badge)}</Text>
                </Overlay.Content>
              ) : null}
            </Overlay>
          </Button>
        ))}
      </HStack>
    </Host>
  );
}
