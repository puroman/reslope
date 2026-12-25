import { Host, Icon as NativeIcon } from "@expo/ui";
import { Platform, View } from "react-native";
import { useColors, type Colors } from "@/theme";
import { icons, type IconName } from "./icons";

export interface IconProps {
  name: IconName;
  size?: number;
  color?: keyof Colors;
  /** What it says to a screen reader. Leave it out beside a text that says the same. */
  label?: string;
}

/** One icon among React Native views. A row or a header takes the icon's name instead. Its color is set here, so the host
    does without the theme: working out Material's roles for every icon is slow. */
export function Icon({ name, size = 24, color = "foreground", label }: IconProps) {
  const colors = useColors();
  const hidden = label === undefined;
  return (
    <View accessible={!hidden} accessibilityRole="image" accessibilityLabel={label} accessibilityElementsHidden={hidden} importantForAccessibility={hidden ? "no-hide-descendants" : "yes"}>
      <Host style={{ width: size, height: size }} pointerEvents="none">
        {/* An SF Symbol is drawn larger than its size, a Material Symbol exactly as large. */}
        <NativeIcon name={icons[name]} size={Platform.OS === "ios" ? size * 0.8 : size} color={colors[color]} style={{ width: size, height: size }} />
      </Host>
    </View>
  );
}
