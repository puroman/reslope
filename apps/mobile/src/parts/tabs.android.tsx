import { Pressable, Text, View } from "react-native";
import { useColors } from "@/theme";
import type { TabsProps } from "./tabs";

/** Material's tabs, which stay between the header and the list. `@expo/ui` does not have them. */
export function Tabs({ names, current, onChange }: TabsProps) {
  const ripple = { color: useColors()["bg-active"] };
  return (
    <View accessibilityRole="tablist" className="flex-row">
      {names.map((name, index) => (
        <Pressable key={name} accessibilityRole="tab" accessibilityState={{ selected: index === current }} android_ripple={ripple} onPress={() => onChange(index)} className="min-h-12 flex-1 items-center">
          <View className="grow justify-center px-1">
            <Text className={`py-2 text-[15px]/[20px] font-medium ${index === current ? "text-foreground" : "text-text-secondary"}`}>{name}</Text>
            {index === current && <View className="absolute inset-x-0 bottom-0 h-[3px] bg-accent-text" />}
          </View>
        </Pressable>
      ))}
    </View>
  );
}
