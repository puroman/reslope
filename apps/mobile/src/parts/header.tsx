import { Stack } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import type { ComponentProps } from "react";
import { Platform, Pressable, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ScrollToTopGuard } from "react-native-screens/experimental";
import type { Library } from "@/data";
import { t } from "@/i18n";
import { useColors } from "@/theme";
import { Filled } from "./button";
import { isDark } from "./contrast";
import { icons, type IconName } from "./icons";
import { Icon } from "./icon";
import { useServerIcon } from "./identity";
import { Surface } from "./surface";
import type { MenuItem } from "./menu";

type ButtonIcon = ComponentProps<typeof Stack.Toolbar.Button>["icon"];

/** A button that opens a menu. */
export interface HeaderMenu {
  icon: IconName;
  label: string;
  items: Items;
  /** A part of its own below the items, and in it a menu for what can be long. */
  also?: { title: string; items: Items; more?: { title: string; icon: IconName; items: Items } };
}
type Items = Pick<MenuItem, "title" | "subtitle" | "icon" | "on" | "disabled" | "onPress">[];

interface HeaderProps {
  title: string;
  /** A menu in place of the way back and the title, on a screen that has nothing before it. */
  menu?: { library: Library; about: string; hideTitle: boolean; onPress: () => void };
  /** A button to close the page, in place of the way back. */
  onCancel?: () => void;
  /** What finishes the page, beside Cancel. Only on an iPhone: Android has it below, as a button of the page. */
  action?: { label: string; disabled?: boolean; busy?: boolean; part?: number; onPress: () => void };
  /** Something else has its place now. */
  hidden?: boolean;
  /** The page below has colors of its own, so on an iPhone too it begins under the header and does not shine through it. */
  solid?: boolean;
  /** The color of the page below, which the header continues. */
  color?: string;
  /** Before the buttons. */
  display?: HeaderMenu;
  buttons?: { icon: IconName; label: string; disabled?: boolean; onPress: () => void }[];
  /** What the button with the three dots offers. */
  more?: HeaderMenu["items"];
}

/** The system toolbar supplies the iPhone's glass, just like the bell on the right. */
function ServerButton({ library, about, onPress }: NonNullable<HeaderProps["menu"]>) {
  const { name, color, tint } = useServerIcon(library);
  if (Platform.OS === "ios") return (
    <Stack.Toolbar placement="left">
      <Stack.Toolbar.Button icon={icons[name] as ButtonIcon} tintColor={tint} accessibilityLabel={about} onPress={onPress} />
    </Stack.Toolbar>
  );
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={about} onPress={onPress} className="mr-3 size-11 items-center justify-center active:opacity-60">
      <Surface />
      <Icon name={name} size={23} color={color} />
    </Pressable>
  );
}

/** The navigator's own header with the way back, a title and buttons on the right. On an iPhone the page scrolls under
    it. A screen without this has no header. */
export function Header({ title, menu, onCancel, action: finish, hidden, solid, color, display, buttons = [], more = [] }: HeaderProps) {
  const action = Platform.OS === "ios" ? finish : undefined, { background } = useColors(), ink = color && (isDark(color) ? "#ffffff" : "#18181b");
  /** Not a component: the toolbar looks at what lies in it. */
  const actions = (items: Items) => items.map(({ title, subtitle, icon, on, disabled, onPress }) => <Stack.Toolbar.MenuAction key={title} icon={icon && icons[icon] as ButtonIcon} subtitle={subtitle} isOn={on} disabled={disabled} onPress={onPress}>{title}</Stack.Toolbar.MenuAction>);
  const opens = ({ icon, label, items, also }: HeaderMenu) => items.length > 0 && (
    <Stack.Toolbar.Menu key={label} icon={icons[icon] as ButtonIcon} tintColor={ink} accessibilityLabel={label}>
      {also ? <Stack.Toolbar.Menu inline>{actions(items)}</Stack.Toolbar.Menu> : actions(items)}
      {also && (
        <Stack.Toolbar.Menu inline title={also.title}>
          {actions(also.items)}
          {also.more && <Stack.Toolbar.Menu title={also.more.title} icon={icons[also.more.icon] as ButtonIcon}>{actions(also.more.items)}</Stack.Toolbar.Menu>}
        </Stack.Toolbar.Menu>
      )}
    </Stack.Toolbar.Menu>
  );
  return (
    <>
      <Stack.Screen options={{ headerShown: !hidden, title, ...(solid && { headerTransparent: false, headerStyle: { backgroundColor: color ?? background }, headerTintColor: ink, headerShadowVisible: Platform.OS === "ios", ...(color && { headerUserInterfaceStyle: isDark(color) ? "dark" as const : "light" as const }) }), ...(menu && {
        headerTitle: menu.hideTitle ? "" : title,
        ...(Platform.OS !== "ios" && { headerLeft: () => <ServerButton {...menu} /> }),
      }) }} />
      {!hidden && menu && Platform.OS === "ios" && <ServerButton {...menu} />}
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
          {display && opens(display)}
          {buttons.map(({ icon, label, disabled, onPress }, place) => (
            <Stack.Toolbar.Button key={place} icon={icons[icon] as ButtonIcon} tintColor={ink} accessibilityLabel={label} disabled={disabled} onPress={onPress} />
          ))}
          {opens({ icon: "more", label: t("More"), items: more })}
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
