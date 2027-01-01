import { useEffect, useEffectEvent, useRef, type ComponentRef, type ReactNode, type RefObject } from "react";
import { Platform, ScrollView, Text, useWindowDimensions, View, type LayoutRectangle, type ScrollViewProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { spaceStep } from "@/theme";
import { usePageStart, useTopSpace } from "./header";
import { Icon } from "./icon";
import type { IconName } from "./icons";

export interface CenteredProps {
  icon: IconName;
  /** `problem` is something that does not work, `warning` something to decide. */
  kind?: "problem" | "warning";
  title: string;
  text: string;
  refreshControl?: ScrollViewProps["refreshControl"];
  /** What to scroll to if the page is longer than the screen: where the children begin, or the end. */
  reveal?: "children" | "end";
  /** The one of the children that has to be seen whole. If what is above it does not fit with it, the page scrolls to it. */
  field?: RefObject<LayoutRectangle | undefined>;
}

const looks = {
  plain: { box: "bg-bg-active", icon: "foreground" },
  problem: { box: "bg-danger-subtle", icon: "destructive" },
  warning: { box: "bg-warning/12 dark:bg-warning/16", icon: "warning-foreground" },
} as const;

/** A page that has one thing to say, with what a person can do about it below. */
export function Centered({ icon, kind, title, text, refreshControl, reveal, field, children }: CenteredProps & { children?: ReactNode }) {
  const { bottom } = useSafeAreaInsets(), start = usePageStart(), top = useTopSpace() - start, { height } = useWindowDimensions(), look = looks[kind ?? "plain"];
  // An iPhone puts the spinner below its header only if the system itself keeps that space free.
  const free = refreshControl && Platform.OS === "ios";
  const page = useRef<ComponentRef<typeof ScrollView>>(null), place = useRef(0), room = useRef(0);
  const show = () => {
    if (reveal === "end") page.current?.scrollToEnd();
    const at = field?.current, above = at && at.y + at.height + 4 > room.current - top ? at.y : 0;
    if (reveal === "children") page.current?.scrollTo({ y: place.current - top - 4 + above });
  };
  const shown = useEffectEvent(show);
  useEffect(() => shown(), [reveal, top]);
  return (
    // With large text it does not fit on the screen.
    <ScrollView ref={page} onLayout={({ nativeEvent }) => { room.current = nativeEvent.layout.height; /* The keyboard takes from it. */ show(); }} refreshControl={refreshControl} keyboardShouldPersistTaps="handled" className="flex-1 bg-background" style={{ marginTop: start }} contentInsetAdjustmentBehavior={free ? "automatic" : "never"} contentContainerClassName={`items-center justify-center px-7 ${free ? "" : "grow"}`}
      contentContainerStyle={free ? { minHeight: height - top - bottom, paddingVertical: spaceStep(6) } : { paddingTop: top + spaceStep(6), paddingBottom: bottom + spaceStep(6) }}>
      <View className={`size-13 items-center justify-center rounded-field ${look.box}`}><Icon name={icon} color={look.icon} /></View>
      <Text accessibilityRole="header" className="mt-4 text-center text-xl/6.75 font-semibold text-foreground">{title}</Text>
      <Text className="mt-2.5 text-center text-base text-text-secondary">{text}</Text>
      <View className="mt-6 gap-2 self-stretch" onLayout={({ nativeEvent }) => { place.current = nativeEvent.layout.y; /* On a turned phone it is higher up. */ show(); }}>{children}</View>
    </ScrollView>
  );
}
