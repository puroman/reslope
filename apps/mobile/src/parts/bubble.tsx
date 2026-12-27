import { Platform, Pressable, Text, View } from "react-native";
import Animated, { FadeInDown, FadeOutDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { MessageProps } from "./message";

/** What a message looks like, without its end. Android has its own for a text that stays the same: this one can count. */
export function Bubble({ text, action }: Pick<MessageProps, "text" | "action">) {
  const { bottom } = useSafeAreaInsets(), edge = Platform.OS === "ios" ? 16 : 12;
  return (
    <Animated.View entering={FadeInDown} exiting={FadeOutDown} pointerEvents="box-none" style={{ position: "absolute", left: edge, right: edge, bottom: bottom + edge, alignItems: "center" }}>
      <View className="min-h-12 max-w-full flex-row items-center gap-4 rounded-[25px] bg-tooltip px-5.5 android:w-full android:justify-between android:rounded-[4px] android:px-4">
        <Text className="shrink py-3 text-[15px]/[20px] font-medium text-on-tooltip android:text-[14px] android:font-normal">{text}</Text>
        {action && (
          <Pressable accessibilityRole="button" onPress={action.onPress} hitSlop={8} className="min-h-11 justify-center active:opacity-60">
            <Text className="text-[15px]/[20px] font-semibold text-on-tooltip underline android:text-[14px] android:font-medium android:no-underline">{action.label}</Text>
          </Pressable>
        )}
      </View>
    </Animated.View>
  );
}
