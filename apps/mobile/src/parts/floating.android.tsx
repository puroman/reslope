import { Icon as NativeIcon } from "@expo/ui";
import { Badge, BadgedBox, Box, HorizontalFloatingToolbar, IconButton, Text } from "@expo/ui/jetpack-compose";
import { useState, type ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";
import { useColors } from "@/theme";
import type { FloatingAction, FloatingProps } from "./floating";
import { Host } from "./host";
import { Icon } from "./icon";
import { icons, type IconName } from "./icons";
import { faint, MenuPopup } from "./menu.android";

/** Its line shows where a dark surface ends over a dark page. A light one has its shadow for that. */
const surface = "rounded-full border border-border dark:border-border-strong bg-tone";
/** Not `elevation`, which can be seen through the button while it fades. */
const shadow = { boxShadow: "0 1px 4px rgba(0, 0, 0, 0.3)" };

export function Floating({ actions, onMenu }: FloatingProps) {
  const colors = useColors();
  return (
    <View className={surface} style={shadow}>
      <Host matchContents>
        <HorizontalFloatingToolbar colors={{ toolbarContainerColor: colors.tone, toolbarContentColor: colors.foreground }}>
          {actions.map(action => <FloatingButton key={action.icon} {...action} onMenu={onMenu} />)}
        </HorizontalFloatingToolbar>
      </Host>
    </View>
  );
}

function FloatingButton({ icon, label, badge, disabled, onPress, menu, onMenu }: FloatingAction & Pick<FloatingProps, "onMenu">) {
  const colors = useColors();
  const { fontScale } = useWindowDimensions();
  const [open, setOpen] = useState(false);
  const show = (now: boolean) => { setOpen(now); onMenu?.(now); };
  const drawn = <NativeIcon name={icons[icon]} size={24} color={disabled ? faint(colors.foreground) : colors.foreground} accessibilityLabel={label} />;
  const button = (
    <IconButton enabled={!disabled} onClick={menu ? () => show(true) : onPress}>
      {/* The button cuts off a badge that grows with the text. Its number is in the label too. */}
      {badge ? (
        <BadgedBox>
          <BadgedBox.Badge><Badge containerColor={colors["avatar-2"]} contentColor={colors["on-avatar"]}><Text style={{ fontSize: 11 / fontScale, lineHeight: 16 / fontScale }}>{badge}</Text></Badge></BadgedBox.Badge>
          {drawn}
        </BadgedBox>
      ) : drawn}
    </IconButton>
  );
  return menu ? <Box>{button}<MenuPopup groups={menu} open={open} onClose={() => show(false)} /></Box> : button;
}

/** Plain views: a button of Compose would take a finger that wants to drag. */
export const Capsule = ({ children }: { children: ReactNode }) => <View className={surface} style={shadow}>{children}</View>;

/** With the line of the capsule around it, it is 48 high. */
export const CapsuleIcon = ({ icon }: { icon: IconName }) => <View className="size-11.5 items-center justify-center"><Icon name={icon} /></View>;

export const useCapsuleInk = () => useColors().foreground;
