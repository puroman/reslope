import { useEffect, useEffectEvent, useRef, type ComponentRef, type ReactNode } from "react";
import { AccessibilityInfo, BackHandler, Platform, Pressable, ScrollView, Text, useWindowDimensions, View, type HostInstance } from "react-native";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "@/i18n";
import { motion } from "@/theme";
import { useBusy } from "./busy";
import { useTopSpace } from "./header";
import { Icon } from "./icon";
import type { IconName } from "./icons";
import { useKeyboardHeight } from "./keyboard";
import { Menu } from "./menu";
import { SheetScroll, type SheetProps } from "./sheet";
import { waiting } from "./waiting";

const none = { top: 0, right: 0, bottom: 0, left: 0 }, comes = FadeIn.duration(motion.base).reduceMotion(ReduceMotion.Never);

/** How much of the right side of the screen a panel takes: 40 %, and what the notch or Android's buttons need there. What a panel
    holds has 16 of its own beside it, which an iPhone counts for the notch. */
export function usePanelWidth() {
  const { width } = useWindowDimensions(), { right } = useSafeAreaInsets();
  return Math.round(0.4 * width) + (Platform.OS === "ios" ? Math.max(0, right - 16) : right);
}

/** What a sheet holds, beside the page of a turned phone. The page has to end where this begins. On Android the page's own color goes
    on behind the clock and the buttons at the side, because these are light or dark for that color. */
export function Panel({ onClose, title, count, button, scrolls, footer, over, message, scroll, scrolled, testID = "panel", children }: Omit<SheetProps, "open" | "resizable">) {
  const ios = Platform.OS === "ios", width = usePanelWidth(), { right, bottom } = useSafeAreaInsets(), top = useTopSpace(), keyboard = useKeyboardHeight(true);
  const back = over?.onBack ?? onClose, hears = useEffectEvent(back), first = useRef<HostInstance>(null);
  useBusy();
  useEffect(() => {
    const { remove } = BackHandler.addEventListener("hardwareBackPress", () => { hears(); return true; });
    // The system does this for a sheet.
    if (first.current) AccessibilityInfo.sendAccessibilityEvent(first.current, "focus");
    return remove;
  }, []);
  return (
    <Animated.View entering={comes} style={{ position: "absolute", bottom: 0, ...(ios ? { top: 0, right: 0, width } : { top, right, width: width - right }) }}>
      <View testID={testID} collapsable={false} onAccessibilityEscape={back} className="flex-1 border-l border-border bg-sheet"
        style={{ paddingRight: ios ? Math.max(0, right - 16) : 0, paddingBottom: keyboard ? keyboard + (ios ? 0 : bottom) : bottom }}>
        {/* Android's keyboard leaves a turned phone too little for the field below. */}
        <View className={`flex-row items-center gap-2 px-3 ${keyboard && !ios ? "" : "min-h-14 pt-2 pb-1"}`}>
          <View className="min-w-11 items-start android:min-w-12">
            {over ? <Small icon="back" label={over.back} onPress={over.onBack} /> : button?.menu ? <Menu icon={button.icon} label={button.label} groups={button.menu} /> : button && <Small {...button} />}
          </View>
          <View ref={first} accessible={!over} accessibilityRole="header" accessibilityLabel={over ? undefined : [title, count].filter(Boolean).join(" ")} className="flex-1">
            {!over && <Text numberOfLines={2} className="text-center text-lg/5.5 font-semibold text-foreground">{title}{count !== undefined && <Text className="font-normal text-text-secondary">{` ${count}`}</Text>}</Text>}
          </View>
          {over?.button ? (
            <Pressable accessibilityRole="button" disabled={over.button.busy} onPress={over.button.onPress} className="min-h-11 justify-center rounded-full bg-bg-active px-4 active:opacity-60 disabled:opacity-64 android:min-h-12">
              <Text className="text-base font-medium text-foreground">{over.button.label}</Text>
            </Pressable>
          ) : <Small icon="close" label={t("Close")} onPress={onClose} />}
        </View>
        <View className="flex-1">
          <View {...(over ? waiting : { className: "flex-1" })}>{scrolls ? children : <SheetScroll ref={scroll} footer {...scrolled}>{children}</SheetScroll>}</View>
          {over && <View className="absolute inset-0">{over.content}</View>}
          <SafeAreaInsetsContext.Provider value={none}>{message}</SafeAreaInsetsContext.Provider>
        </View>
        {footer && <Footer>{footer}</Footer>}
      </View>
    </Animated.View>
  );
}

/** With the keyboard there is room for little more than a line. What is higher scrolls then, and the text and its button stay in sight. */
function Footer({ children }: { children: ReactNode }) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  return <ScrollView ref={scroll} onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })} onLayout={() => scroll.current?.scrollToEnd({ animated: false })} alwaysBounceVertical={false} keyboardShouldPersistTaps="handled" className="shrink grow-0">{children}</ScrollView>;
}

const Small = ({ icon, label, onPress }: { icon: IconName; label: string; onPress?: () => void }) => (
  <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} className="size-11 items-center justify-center rounded-full active:opacity-60 android:size-12 ios:bg-bg-active"><Icon name={icon} size={20} /></Pressable>
);
