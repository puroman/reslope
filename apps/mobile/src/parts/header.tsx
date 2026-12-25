import { Stack } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import type { ComponentProps } from "react";
import { Platform, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "@/i18n";
import { icons, type IconName } from "./icons";
import { Menu, type MenuProps } from "./menu";

type ButtonIcon = ComponentProps<typeof Stack.Toolbar.Button>["icon"];

interface HeaderProps {
  title: string;
  /** A menu in place of the way back and the title, on a screen that has nothing before it. */
  menu?: Omit<MenuProps, "maxWidth">;
  /** A button to close the page, in place of the way back. */
  onCancel?: () => void;
  buttons?: { icon: IconName; label: string; onPress: () => void }[];
}

/** The navigator's own header with the way back, a title and buttons on the right. On an iPhone the page scrolls under
    it. A screen without this has no header. */
export function Header({ title, menu, onCancel, buttons = [] }: HeaderProps) {
  const { width } = useWindowDimensions();
  // The header does not hold its left side back, so a long name would lie under the buttons.
  const maxWidth = width - 120 - 56 * buttons.length;
  return (
    <>
      <Stack.Screen options={{ headerShown: true, title, ...(menu && { headerTitle: "", headerLeft: () => <Menu {...menu} maxWidth={maxWidth} /> }) }} />
      {onCancel && (
        <Stack.Toolbar placement="left">
          <Stack.Toolbar.Button icon={icons.close as ButtonIcon} accessibilityLabel={t("Cancel")} onPress={onCancel} />
        </Stack.Toolbar>
      )}
      <Stack.Toolbar placement="right">
        {buttons.map(({ icon, label, onPress }) => (
          <Stack.Toolbar.Button key={icon} icon={icons[icon] as ButtonIcon} accessibilityLabel={label} onPress={onPress} />
        ))}
      </Stack.Toolbar>
    </>
  );
}

/** What a page of React Native views leaves free at its top. An iPhone's header lies over the page, Android's above it. */
export function useTopSpace() {
  const { top } = useSafeAreaInsets(), header = useHeaderHeight();
  if (Platform.OS === "android") return header > 0 ? 0 : top;
  return Math.max(top, header);
}
