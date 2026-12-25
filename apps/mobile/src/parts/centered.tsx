import type { ReactNode } from "react";
import { Platform, ScrollView, Text, useWindowDimensions, View, type ScrollViewProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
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
}

const looks = {
  plain: { box: "bg-bg-active", icon: "foreground" },
  problem: { box: "bg-danger-subtle", icon: "destructive" },
  warning: { box: "bg-warning/12 dark:bg-warning/16", icon: "warning-foreground" },
} as const;

/** A page that has one thing to say, with what a person can do about it below. */
export function Centered({ icon, kind, title, text, refreshControl, children }: CenteredProps & { children?: ReactNode }) {
  const { bottom } = useSafeAreaInsets(), start = usePageStart(), top = useTopSpace() - start, { height } = useWindowDimensions(), look = looks[kind ?? "plain"];
  // An iPhone puts the spinner below its header only if the system itself keeps that space free.
  const free = refreshControl && Platform.OS === "ios";
  return (
    // With large text it does not fit on the screen.
    <ScrollView refreshControl={refreshControl} keyboardShouldPersistTaps="handled" className="flex-1 bg-background" style={{ marginTop: start }} contentInsetAdjustmentBehavior={free ? "automatic" : "never"} contentContainerClassName={`items-center justify-center px-7 ${free ? "" : "grow"}`}
      contentContainerStyle={free ? { minHeight: height - top - bottom, paddingVertical: 24 } : { paddingTop: top + 24, paddingBottom: bottom + 24 }}>
      <View className={`size-13 items-center justify-center rounded-[14px] ${look.box}`}><Icon name={icon} color={look.icon} /></View>
      <Text accessibilityRole="header" className="mt-4 text-center text-[20px]/[27px] font-semibold text-foreground">{title}</Text>
      <Text className="mt-2.5 text-center text-base text-text-secondary">{text}</Text>
      <View className="mt-6 gap-2 self-stretch">{children}</View>
    </ScrollView>
  );
}
