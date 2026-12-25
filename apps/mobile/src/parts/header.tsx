import { Stack } from "expo-router";
import type { ComponentProps } from "react";
import { icons, type IconName } from "./icons";
import { Menu, type MenuProps } from "./menu";

type ButtonIcon = ComponentProps<typeof Stack.Toolbar.Button>["icon"];

interface HeaderProps {
  title: string;
  /** A menu in place of the way back and the title, on a screen that has nothing before it. */
  menu?: MenuProps;
  buttons?: { icon: IconName; label: string; onPress: () => void }[];
}

/** The navigator's own header with the way back, a title and buttons on the right. On an iPhone the page scrolls under
    it. A screen without this has no header. */
export function Header({ title, menu, buttons = [] }: HeaderProps) {
  return (
    <>
      <Stack.Screen options={{ headerShown: true, title, ...(menu && { headerTitle: "", headerLeft: () => <Menu {...menu} /> }) }} />
      <Stack.Toolbar placement="right">
        {buttons.map(({ icon, label, onPress }) => (
          <Stack.Toolbar.Button key={icon} icon={icons[icon] as ButtonIcon} accessibilityLabel={label} onPress={onPress} />
        ))}
      </Stack.Toolbar>
    </>
  );
}
