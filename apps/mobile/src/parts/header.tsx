import { Stack } from "expo-router";
import type { ComponentProps } from "react";
import { icons, type IconName } from "./icons";

type ButtonIcon = ComponentProps<typeof Stack.Toolbar.Button>["icon"];

/** The navigator's own header with the way back, a title and buttons on the right. On an iPhone the page scrolls under
    it. A screen without this has no header. */
export function Header({ title, buttons = [] }: { title: string; buttons?: { icon: IconName; label: string; onPress: () => void }[] }) {
  return (
    <>
      <Stack.Screen options={{ headerShown: true, title }} />
      <Stack.Toolbar placement="right">
        {buttons.map(({ icon, label, onPress }) => (
          <Stack.Toolbar.Button key={icon} icon={icons[icon] as ButtonIcon} accessibilityLabel={label} onPress={onPress} />
        ))}
      </Stack.Toolbar>
    </>
  );
}
