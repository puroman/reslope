import { Box } from "@expo/ui/jetpack-compose";
import { cloneElement, useState } from "react";
import { Pressable, View } from "react-native";
import { useColors } from "@/theme";
import type { HeldMenuProps } from "./held-menu";
import { Host } from "./host";
import { MenuPopup } from "./menu.android";

/** The three dots are plain views, and Compose gets a host only when somebody opens the menu: a host for each card would
    make a list slow. */
export function HeldMenu({ onPress, signs = [], items, onItem, dots, button, children }: HeldMenuProps) {
  const [open, setOpen] = useState<boolean>();
  const show = () => setOpen(true), ripple = { borderless: true, radius: 20, color: useColors()["bg-active"] };
  return (
    // Without a view of its own here, the menu's host, which has no size, would be a child of the list. The list leaves out such a child.
    <View collapsable={false}>
      {cloneElement(children, { onPress, onLongPress: show })}
      {dots && (
        // TalkBack has the card's own actions, so it does not stop here.
        <Pressable importantForAccessibility="no-hide-descendants" onPress={show} android_ripple={ripple} className={`absolute items-center justify-center gap-[3px] ${dots === "row" ? "inset-y-0 right-0 w-12" : "right-[-14px] bottom-0 h-12 w-11"}`}>
          {[0, 1, 2].map(dot => <View key={dot} className="size-1 rounded-full bg-text-secondary" />)}
        </Pressable>
      )}
      {button && (
        <Pressable accessibilityRole="button" accessibilityLabel={button} onPress={show} android_ripple={ripple} className="absolute top-0 right-1 size-12 flex-row items-center justify-center gap-[3px]">
          {[0, 1, 2].map(dot => <View key={dot} className="size-1 rounded-full bg-text-secondary" />)}
        </Pressable>
      )}
      {open !== undefined && (
        <View pointerEvents="box-none" className={`absolute right-0 ${button ? "top-12" : "bottom-0"}`}>
          <Host matchContents>
            <Box><MenuPopup open={open} onClose={() => setOpen(false)} groups={[{ row: true, items: signs }, { items }].filter(({ items }) => items.length > 0).map(group => ({ ...group, items: group.items.map(item => ({ ...item, onPress: () => onItem(item.id) })) }))} /></Box>
          </Host>
        </View>
      )}
    </View>
  );
}
