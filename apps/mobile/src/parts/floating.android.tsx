import { Icon } from "@expo/ui";
import { Badge, BadgedBox, FilledIconButton, HorizontalFloatingToolbar, IconButton, Text } from "@expo/ui/jetpack-compose";
import { size } from "@expo/ui/jetpack-compose/modifiers";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useColors } from "@/theme";
import type { FloatingAction, FloatingProps } from "./floating";
import { Host } from "./host";
import { icons } from "./icons";

export function Floating({ actions, at }: FloatingProps) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const symbol = ({ icon, label, badge }: FloatingAction) => {
    const drawn = <Icon name={icons[icon]} size={24} color={colors.foreground} accessibilityLabel={label} />;
    if (!badge) return drawn;
    return (
      <BadgedBox>
        <BadgedBox.Badge><Badge containerColor={colors["avatar-2"]} contentColor={colors["on-avatar"]}><Text>{String(badge)}</Text></Badge></BadgedBox.Badge>
        {drawn}
      </BadgedBox>
    );
  };
  const [first] = actions;
  return (
    <Host matchContents style={[{ position: "absolute" }, at === "top" ? { top: insets.top + 8, left: 8 } : { bottom: insets.bottom + 16, alignSelf: "center" }]}>
      {actions.length > 1 || !first ? (
        <HorizontalFloatingToolbar colors={{ toolbarContainerColor: colors.tone, toolbarContentColor: colors.foreground }}>
          {actions.map(action => <IconButton key={action.icon} onClick={action.onPress}>{symbol(action)}</IconButton>)}
        </HorizontalFloatingToolbar>
      ) : (
        <FilledIconButton onClick={first.onPress} colors={{ containerColor: colors.tone, contentColor: colors.foreground }} modifiers={[size(48, 48)]}>{symbol(first)}</FilledIconButton>
      )}
    </Host>
  );
}
