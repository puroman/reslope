import { Text, Toggle } from "@expo/ui/swift-ui";
import { font, foregroundStyle } from "@expo/ui/swift-ui/modifiers";
import type { ComponentProps } from "react";
import { View } from "react-native";
import { useColors } from "@/theme";
import { Host } from "./host";

export interface SwitchProps {
  title: string;
  /** What it covers, in a second line. */
  subtitle?: string;
  on: boolean;
  onChange: (on: boolean) => void;
}

/** One setting among the system's own parts. The whole row is one switch for VoiceOver. */
export function SwitchRow({ title, subtitle, on, onChange, modifiers }: SwitchProps & Pick<ComponentProps<typeof Toggle>, "modifiers">) {
  const colors = useColors();
  return (
    <Toggle isOn={on} onIsOnChange={onChange} modifiers={modifiers}>
      <Text modifiers={[font({ textStyle: "body", weight: "medium" }), foregroundStyle(colors.foreground)]}>{title}</Text>
      {subtitle && <Text modifiers={[font({ textStyle: "footnote" }), foregroundStyle(colors["muted-foreground"])]}>{subtitle}</Text>}
    </Toggle>
  );
}

/** One setting on a card of its own, on a page of React Native views. */
export function SwitchCard(props: SwitchProps) {
  return (
    <View className="rounded-[18px] bg-grouped px-4 py-3">
      <Host matchContents={{ vertical: true }}><SwitchRow {...props} /></Host>
    </View>
  );
}
