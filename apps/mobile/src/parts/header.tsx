import type { InstanceLook } from "@reslope/client";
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
import { headerMenu, type HeaderMenu } from "./header-menu";
import { icons, type IconName } from "./icons";
import { Icon } from "./icon";
import { useServerIcon } from "./identity";
import { ServerMark } from "./picture";
import { Surface } from "./surface";

type ButtonIcon = ComponentProps<typeof Stack.Toolbar.Button>["icon"];

interface HeaderProps {
  title: string;
  /** A menu in place of the way back and the title, on a screen that has nothing before it. */
  menu?: { library: Library; look?: InstanceLook; about: string; hideTitle: boolean; onPress: () => void };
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
function ServerButton({ library, look, about, onPress }: NonNullable<HeaderProps["menu"]>) {
  const { name, color, tint } = useServerIcon(library);
  if (look && Platform.OS === "ios") return (
    <Stack.Toolbar placement="left">
      <Stack.Toolbar.View>
        <ScrollToTopGuard>
          <Pressable accessibilityRole="button" accessibilityLabel={about} onPress={onPress} className="size-11 items-center justify-center active:opacity-60">
            <ServerMark look={look} />
          </Pressable>
        </ScrollToTopGuard>
      </Stack.Toolbar.View>
    </Stack.Toolbar>
  );
  if (Platform.OS === "ios") return (
    <Stack.Toolbar placement="left">
      <Stack.Toolbar.Button icon={icons[name] as ButtonIcon} tintColor={tint} accessibilityLabel={about} onPress={onPress} />
    </Stack.Toolbar>
  );
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={about} onPress={onPress} className="mr-3 size-11 items-center justify-center active:opacity-60">
      <Surface flat />
      {look ? <ServerMark look={look} /> : <Icon name={name} size={24} color={color} />}
    </Pressable>
  );
}

/** The navigator's own header with the way back, a title and buttons on the right. On an iPhone the page scrolls under
    it. A screen without this has no header. */
export function Header({ title, menu, onCancel, action: finish, hidden, solid, color, display, buttons = [], more = [] }: HeaderProps) {
  const action = Platform.OS === "ios" ? finish : undefined, colors = useColors(), ink = color && colors[isDark(color) ? "paper" : "on-light"];
  return (
    <>
      <Stack.Screen options={{ headerShown: !hidden, title, ...(solid && { headerTransparent: false, headerStyle: { backgroundColor: color ?? colors.background }, headerTintColor: ink, headerShadowVisible: Platform.OS === "ios", ...(color && { headerUserInterfaceStyle: isDark(color) ? "dark" as const : "light" as const }) }), ...(menu && {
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
                  <Text allowFontScaling={false} className="text-plain-lg font-medium text-primary-foreground">{action.label}</Text>
                </Pressable>
              </ScrollToTopGuard>
            </Stack.Toolbar.View>
          )}
          {display && headerMenu(display, ink)}
          {buttons.map(({ icon, label, disabled, onPress }, place) => (
            <Stack.Toolbar.Button key={place} icon={icons[icon] as ButtonIcon} tintColor={ink} accessibilityLabel={label} disabled={disabled} onPress={onPress} />
          ))}
          {headerMenu({ icon: "more", label: t("More"), items: more }, ink)}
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
