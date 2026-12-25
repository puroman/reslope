import { ListItem, Text } from "@expo/ui";
import { Switch } from "@expo/ui/jetpack-compose";
import { toggleable } from "@expo/ui/jetpack-compose/modifiers";
import { View } from "react-native";
import { useColors, type Colors } from "@/theme";
import { Host } from "./host";
import type { SwitchProps } from "./switch";

/** One setting as a row. A function and not a component, because a group knows its rows only as `ListItem`. */
export function switchItem({ title, subtitle, on, onChange }: SwitchProps, colors: Colors, key?: string) {
  return (
    <ListItem
      key={key}
      colors={{ containerColor: colors.card }}
      // The whole row is the switch, so TalkBack reads one thing: name, state and role.
      modifiers={[toggleable(on, () => onChange(!on), { role: "switch" })]}
      supportingText={subtitle && <Text textStyle={{ fontSize: 14, lineHeight: 20, color: colors["muted-foreground"] }}>{subtitle}</Text>}
      trailing={<Switch value={on} />}
    >
      <Text textStyle={{ fontSize: 16, lineHeight: 24, fontWeight: "500", color: colors.foreground }}>{title}</Text>
    </ListItem>
  );
}

export function SwitchCard(props: SwitchProps) {
  const colors = useColors();
  return (
    <View className="overflow-hidden rounded-2xl bg-card">
      <Host matchContents={{ vertical: true }}>{switchItem(props, colors)}</Host>
    </View>
  );
}
