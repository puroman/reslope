import { BottomSheet, Button, Host, HStack, Image, Menu, RNHostView, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import { accessibilityAddTraits, accessibilityLabel, buttonBorderShape, buttonStyle, controlSize, font, foregroundStyle, frame, ignoreSafeArea, lineLimit, menuOrder, menuStyle, padding, presentationBackground, presentationBackgroundInteraction, presentationDetents, presentationDragIndicator, type PresentationDetent } from "@expo/ui/swift-ui/modifiers";
import { useState, type ComponentProps, type ReactNode } from "react";
import { Platform, ScrollView, useWindowDimensions, View, type ScrollViewProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "@/i18n";
import { useColors } from "@/theme";
import { icons, type IconName } from "./icons";
import { MenuItems, type MenuGroup } from "./menu";
import { waiting } from "./waiting";

export interface SheetProps {
  open: boolean;
  /** Someone closes it: set `open` to false. */
  onClose: () => void;
  title: string;
  /** A number beside the title. */
  count?: number;
  button?: { icon: IconName; label: string } & ({ onPress: () => void; menu?: undefined } | { menu: MenuGroup[]; onPress?: undefined });
  /** How it starts each time if it can be made larger and smaller. The page above the half is not dimmed, but takes no taps.
      Without this it is as high as what it holds. */
  resizable?: "half" | "full";
  /** Stays at the bottom of a resizable sheet, above the keyboard. */
  footer?: ReactNode;
  /** Takes the place of the title and of what a resizable sheet holds, which waits below it where it was. It scrolls in a `SheetScroll`. */
  over?: { onBack: () => void; back: string; content: ReactNode };
  testID?: string;
  children: ReactNode;
}

/** What scrolls in a resizable sheet. A list with nothing below it goes on to the edge of the sheet. */
export function SheetScroll({ footer = false, ...props }: ScrollViewProps & { footer?: boolean }) {
  const { bottom } = useSafeAreaInsets();
  return <ScrollView className="absolute inset-0" contentContainerStyle={footer ? undefined : { paddingBottom: bottom }} keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled" {...props} />;
}

const half: PresentationDetent = { fraction: 0.6 };
const glass = Number.parseInt(String(Platform.Version), 10) >= 26;

/** The system's sheet over the bottom of the page. Keep it drawn while it is closed, so that it can slide away. */
export function Sheet({ open, onClose, title, count, button, resizable, footer, over, testID, children }: SheetProps) {
  const colors = useColors();
  const { height } = useWindowDimensions();
  const start = resizable === "full" ? "large" : half;
  const [detent, setDetent] = useState<PresentationDetent>(start);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setDetent(start);
  }
  const round = ({ icon, label, onPress, menu }: NonNullable<SheetProps["button"]>) => {
    const look = [accessibilityLabel(label), buttonStyle(glass ? "glass" : "bordered"), buttonBorderShape("circle"), controlSize("large")];
    // The frame makes all buttons the same size, whatever the shape of the symbol.
    const symbol = <Image systemName={icons[icon] as ComponentProps<typeof Image>["systemName"]} modifiers={[font({ size: 17, weight: "medium" }), frame({ width: 20, height: 20 })]} />;
    return menu
      ? <Menu label={symbol} modifiers={[menuStyle("button"), menuOrder("fixed"), ...look]}><MenuItems groups={menu} /></Menu>
      : <Button onPress={onPress} modifiers={look}>{symbol}</Button>;
  };
  return (
    <Host style={{ position: "absolute" }}>
      <BottomSheet isPresented={open} onIsPresentedChange={now => { if (!now) onClose(); }} fitToContents={!resizable}>
        <VStack spacing={0} modifiers={[
          foregroundStyle(colors.foreground),
          presentationBackground(colors.sheet),
          presentationDragIndicator(resizable ? "visible" : "hidden"),
          ...(resizable ? [
            presentationDetents([half, "large"], { selection: detent, onSelectionChange: setDetent }),
            presentationBackgroundInteraction({ type: "enabledUpThrough", detent: half }),
            ...(footer ? [] : [ignoreSafeArea({ regions: "container", edges: "bottom" })]),
          ] : []),
        ]}>
          <HStack modifiers={[padding({ horizontal: 16, top: resizable ? 20 : 16, bottom: 8 })]}>
            {over ? round({ icon: "back", label: over.back, onPress: over.onBack }) : button ? round(button) : <Spacer modifiers={[frame({ width: 44 })]} />}
            <Spacer />
            <HStack spacing={6} modifiers={[accessibilityAddTraits(["isHeader"])]}>
              <Text modifiers={[font({ textStyle: "headline" }), lineLimit(2)]}>{over ? "" : title}</Text>
              {count !== undefined && !over && <Text modifiers={[font({ textStyle: "headline", weight: "regular" }), foregroundStyle(colors["text-secondary"])]}>{String(count)}</Text>}
            </HStack>
            <Spacer />
            {round({ icon: "close", label: t("Close"), onPress: onClose })}
          </HStack>
          <RNHostView matchContents={resizable ? undefined : { vertical: true }}>
            {resizable ? (
              <View testID={testID} collapsable={false} className="flex-1">
                {/* The list lies outside the flow. Otherwise its full height becomes the least height of the sheet. */}
                <View className="flex-1">
                  <View {...(over ? waiting : { className: "flex-1" })}><SheetScroll footer={Boolean(footer)}>{children}</SheetScroll></View>
                  {over && <View className="absolute inset-0">{over.content}</View>}
                </View>
                {footer}
              </View>
            ) : (
              // Without a width of its own. Otherwise the longest line becomes the least width, and large text runs off the sheet.
              <View testID={testID} collapsable={false} className="w-0 min-w-full">
                <ScrollView className="grow-0" style={{ maxHeight: height * 0.75 }} alwaysBounceVertical={false}>{children}</ScrollView>
              </View>
            )}
          </RNHostView>
        </VStack>
      </BottomSheet>
    </Host>
  );
}
