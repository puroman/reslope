import { Icon as NativeIcon } from "@expo/ui";
import { useColors } from "@/theme";
import { Host } from "./host";
import type { IconProps } from "./icon";
import { icons } from "./icons";

export function Icon({ name, size = 24, color = "foreground", label }: IconProps) {
  const colors = useColors();
  return (
    <Host style={{ width: size, height: size }} pointerEvents="none">
      <NativeIcon name={icons[name]} size={size} color={colors[color]} accessibilityLabel={label} />
    </Host>
  );
}
