import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { useColors, type Colors } from "@/theme";
import { icons, type IconName } from "./icons";

export interface IconProps {
  name: IconName;
  size?: number;
  color?: keyof Colors;
  /** What it says to a screen reader. Leave it out beside a text that says the same. */
  label?: string;
}

/** One icon among React Native views. A row or a header takes the icon's name instead. */
export function Icon({ name, size = 24, color = "foreground", label }: IconProps) {
  const colors = useColors();
  return (
    <SymbolView
      name={icons[name] as SymbolViewProps["name"]}
      size={size}
      tintColor={colors[color]}
      accessible={label !== undefined}
      accessibilityElementsHidden={label === undefined}
      accessibilityLabel={label}
      accessibilityRole="image"
    />
  );
}
