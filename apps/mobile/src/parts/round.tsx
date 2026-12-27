import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Pressable, Text, View, type HostInstance } from "react-native";
import { Capsule, CapsuleIcon, useCapsuleInk, type PageBehind } from "./floating";
import type { IconName } from "./icons";

export interface RoundProps {
  icon: IconName;
  /** What it says to a screen reader, with the number on the badge. */
  label: string;
  badge?: string;
  onPress: () => void;
  page?: PageBehind;
  /** A screen reader goes to it when it appears. */
  focus?: boolean;
  /** A few words in the same capsule. With a `label` they are a button of their own. */
  tag?: { text: string; label?: undefined } | { text: string; label: string; onPress: () => void };
  /** The words come after the button and not before it. */
  mirrored?: boolean;
  /** The tag is there without the button. */
  alone?: boolean;
}

/** One round button that floats over a page. It is a view of React Native with the system's look, so that it can be dragged and
    a screen reader can be sent to it. */
export function Round({ icon, label, badge, onPress, page, focus, tag, mirrored, alone }: RoundProps) {
  const button = useRef<HostInstance>(null), ink = useCapsuleInk(page), [pressed, setPressed] = useState(false);
  useEffect(() => { if (focus && !alone && button.current) AccessibilityInfo.sendAccessibilityEvent(button.current, "focus"); }, [focus, alone]);
  // A button that is gone after its tap does not hear that the finger was lifted.
  const press = (act: () => void) => ({ onPressIn: () => setPressed(true), onPressOut: () => setPressed(false), onPress() { setPressed(false); act(); }, accessibilityRole: "button" as const });
  return (
    // Glass that is a little transparent is not drawn as glass any more, so there it grows, as the system's own does.
    <View className={pressed ? `${tag ? "ios:scale-105" : "ios:scale-110"} android:opacity-70` : ""}>
      <Capsule page={page}>
        <View className={mirrored ? "flex-row-reverse" : "flex-row"}>
          {tag && (
            <Pressable {...(tag.label === undefined ? { accessible: true, disabled: true } : { ...press(tag.onPress), accessibilityLabel: tag.label })} className={`min-h-11 shrink justify-center android:min-h-11.5 ${alone ? "px-4" : mirrored ? "pr-4" : "pl-4"}`}>
              {/* It lies over the page, so it grows only as far as the capsule is high. */}
              <Text numberOfLines={1} maxFontSizeMultiplier={2} className="text-[15px]/[20px] font-medium" style={{ color: ink }}>{tag.text}</Text>
            </Pressable>
          )}
          {!alone && <Pressable {...press(onPress)} ref={button} accessibilityLabel={label}>
            <View pointerEvents="none">
              <CapsuleIcon icon={icon} page={page} />
              {badge && <Text allowFontScaling={false} className={`absolute -top-1 min-w-4.5 rounded-full bg-avatar-2 px-1 text-center text-[11px]/[18px] font-semibold text-on-avatar ${mirrored ? "-left-1" : "-right-1"}`}>{badge}</Text>}
            </View>
          </Pressable>}
        </View>
      </Capsule>
    </View>
  );
}
