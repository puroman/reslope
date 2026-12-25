import { Icon } from "@expo/ui";
import { Badge, BadgedBox, Box, FilledIconButton, HorizontalFloatingToolbar, IconButton, Text } from "@expo/ui/jetpack-compose";
import { size } from "@expo/ui/jetpack-compose/modifiers";
import { useState } from "react";
import { useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useColors } from "@/theme";
import type { FloatingAction, FloatingProps } from "./floating";
import { Host } from "./host";
import { icons } from "./icons";
import { MenuPopup } from "./menu.android";

export function Floating({ actions, at }: FloatingProps) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const several = actions.length > 1;
  const buttons = actions.map(action => <FloatingButton key={action.icon} {...action} round={!several} />);
  return (
    <Host matchContents style={[{ position: "absolute" }, at === "top" ? { top: insets.top + 8, left: 8 } : { bottom: insets.bottom + 16, alignSelf: "center" }]}>
      {several
        ? <HorizontalFloatingToolbar colors={{ toolbarContainerColor: colors.tone, toolbarContentColor: colors.foreground }}>{buttons}</HorizontalFloatingToolbar>
        : buttons}
    </Host>
  );
}

function FloatingButton({ icon, label, badge, onPress, menu, round }: FloatingAction & { round: boolean }) {
  const colors = useColors();
  const { fontScale } = useWindowDimensions();
  const [open, setOpen] = useState(false);
  const onClick = menu ? () => setOpen(true) : onPress;
  const drawn = <Icon name={icons[icon]} size={24} color={colors.foreground} accessibilityLabel={label} />;
  // The button cuts off a badge that grows with the text. Its number is in the label too.
  const symbol = badge ? (
    <BadgedBox>
      <BadgedBox.Badge><Badge containerColor={colors["avatar-2"]} contentColor={colors["on-avatar"]}><Text style={{ fontSize: 11 / fontScale, lineHeight: 16 / fontScale }}>{String(badge)}</Text></Badge></BadgedBox.Badge>
      {drawn}
    </BadgedBox>
  ) : drawn;
  const button = round
    ? <FilledIconButton onClick={onClick} colors={{ containerColor: colors.tone, contentColor: colors.foreground }} modifiers={[size(48, 48)]}>{symbol}</FilledIconButton>
    : <IconButton onClick={onClick}>{symbol}</IconButton>;
  return menu ? <Box>{button}<MenuPopup groups={menu} open={open} onClose={() => setOpen(false)} /></Box> : button;
}
