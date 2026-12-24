import { useEffect } from "react";
import { AccessibilityInfo, Pressable, Text, View } from "react-native";
import Animated, { FadeInDown, FadeOutDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

export interface MessageProps {
  text: string;
  action?: { label: string; onPress: () => void };
  /** Height of what stays at the bottom of the screen, such as a search field. */
  above?: number;
  /** It stays until it is left out, instead of going by itself. */
  stays?: boolean;
  /** It is over: leave it out. A tap on the action calls only the action. */
  onDone: () => void;
}

/** A short message over the bottom of the page. An iPhone has no part of its own for this, so it is drawn here. */
export function Message({ text, action, above = 0, stays, onDone }: MessageProps) {
  const { bottom } = useSafeAreaInsets();
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(text);
    if (stays) return;
    // As long as Android shows its own.
    const timer = setTimeout(onDone, action ? 10_000 : 4_000);
    return () => clearTimeout(timer);
    // Once per message: a new callback does not start the time again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, stays]);
  return (
    <Animated.View entering={FadeInDown} exiting={FadeOutDown} pointerEvents="box-none" style={{ position: "absolute", left: 16, right: 16, bottom: bottom + above + 16, alignItems: "center" }}>
      <View className="min-h-12 max-w-full flex-row items-center gap-4 rounded-[25px] bg-tooltip px-5.5">
        <Text className="shrink py-3 text-[15px]/[20px] font-medium text-on-tooltip">{text}</Text>
        {action && (
          <Pressable accessibilityRole="button" onPress={action.onPress} hitSlop={8} className="min-h-11 justify-center active:opacity-60">
            <Text className="text-[15px]/[20px] font-semibold text-on-tooltip underline">{action.label}</Text>
          </Pressable>
        )}
      </View>
    </Animated.View>
  );
}
