import { Stack } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import type { ComponentProps } from "react";
import { Platform, Pressable, Text, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ScrollToTopGuard } from "react-native-screens/experimental";
import { t } from "@/i18n";
import { Filled } from "./button";
import { icons, type IconName } from "./icons";
import { Menu, type MenuItem, type MenuProps } from "./menu";

type ButtonIcon = ComponentProps<typeof Stack.Toolbar.Button>["icon"];

interface HeaderProps {
  title: string;
  /** A menu in place of the way back and the title, on a screen that has nothing before it. */
  menu?: Omit<MenuProps, "maxWidth">;
  /** A button to close the page, in place of the way back. */
  onCancel?: () => void;
  /** What finishes the page, beside Cancel. Only on an iPhone: Android has it below, as a button of the page. */
  action?: { label: string; disabled?: boolean; busy?: boolean; part?: number; onPress: () => void };
  /** Something else has its place now. */
  hidden?: boolean;
  buttons?: { icon: IconName; label: string; onPress: () => void }[];
  /** What the button with the three dots offers. */
  more?: Pick<MenuItem, "title" | "icon" | "onPress">[];
}

/** The navigator's own header with the way back, a title and buttons on the right. On an iPhone the page scrolls under
    it. A screen without this has no header. */
export function Header({ title, menu, onCancel, action: finish, hidden, buttons = [], more = [] }: HeaderProps) {
  const { width } = useWindowDimensions();
  // The header does not hold its left side back, so a long name would lie under the buttons.
  const action = Platform.OS === "ios" ? finish : undefined;
  const maxWidth = width - 120 - 56 * buttons.length;
  return (
    <>
      <Stack.Screen options={{ headerShown: !hidden, title, ...(menu && { headerTitle: "", headerLeft: () => <Menu {...menu} maxWidth={maxWidth} /> }) }} />
      {onCancel && (
        <Stack.Toolbar placement="left">
          {action ? <Stack.Toolbar.Button onPress={onCancel}>{t("Cancel")}</Stack.Toolbar.Button>
            : <Stack.Toolbar.Button icon={icons.close as ButtonIcon} accessibilityLabel={t("Cancel")} onPress={onCancel} />}
        </Stack.Toolbar>
      )}
      {/* A toolbar brings a hidden header back. */}
      {!hidden && (
        <Stack.Toolbar placement="right">
          {/* The system's own strong button blends its text into the glass, so dark text on a light one would be gone. */}
          {action && (
            <Stack.Toolbar.View hidesSharedBackground>
              {/* Since iOS 27 a tap in the header sends the page to its start, also one on a button that is not the system's own. */}
              <ScrollToTopGuard>
                <Pressable accessibilityRole="button" accessibilityLabel={action.part === undefined ? action.label : t("Publishing… {percent}%", { percent: action.part })} aria-busy={Boolean(action.busy)} disabled={action.disabled || action.busy} onPress={action.onPress}
                  className={`h-11 min-w-16 items-center justify-center overflow-hidden rounded-full bg-primary px-4 active:opacity-80 ${action.part === undefined ? "disabled:opacity-64" : ""}`}>
                  {action.part !== undefined && <Filled part={action.part} />}
                  <Text allowFontScaling={false} className="text-[17px] font-medium text-primary-foreground">{action.label}</Text>
                </Pressable>
              </ScrollToTopGuard>
            </Stack.Toolbar.View>
          )}
          {buttons.map(({ icon, label, onPress }, place) => (
            <Stack.Toolbar.Button key={place} icon={icons[icon] as ButtonIcon} accessibilityLabel={label} onPress={onPress} />
          ))}
          {more.length > 0 && (
            <Stack.Toolbar.Menu icon={icons.more as ButtonIcon} accessibilityLabel={t("More")}>
              {more.map(({ title, icon, onPress }) => <Stack.Toolbar.MenuAction key={title} icon={icon && icons[icon] as ButtonIcon} onPress={onPress}>{title}</Stack.Toolbar.MenuAction>)}
            </Stack.Toolbar.Menu>
          )}
        </Stack.Toolbar>
      )}
    </>
  );
}

/** Where a page that scrolls begins. Without a header that is below the clock, so that nothing readable runs behind it. */
export function usePageStart() {
  const { top } = useSafeAreaInsets();
  return useHeaderHeight() > 0 ? 0 : top;
}

/** What a page of React Native views leaves free at its top. An iPhone's header lies over the page, Android's above it. */
export function useTopSpace() {
  const { top } = useSafeAreaInsets(), header = useHeaderHeight();
  if (Platform.OS === "android") return header > 0 ? 0 : top;
  return Math.max(top, header);
}

/** The same for a page that scrolls, with its bottom. An iPhone keeps that space free itself, with `contentInsetAdjustmentBehavior`. */
export function useScrollSpace() {
  const { bottom } = useSafeAreaInsets(), top = useTopSpace();
  return Platform.OS === "ios" ? { top: 0, bottom: 0 } : { top, bottom };
}
