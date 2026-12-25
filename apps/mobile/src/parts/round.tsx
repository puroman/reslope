import { useEffect, useRef } from "react";
import { AccessibilityInfo, Pressable, View, type HostInstance } from "react-native";
import { Face, type PageBehind } from "./floating";
import type { IconName } from "./icons";

export interface RoundProps {
  icon: IconName;
  label: string;
  onPress: () => void;
  page?: PageBehind;
  /** A screen reader goes to it when it appears. */
  focus?: boolean;
}

/** One round button that floats over a page. It is a view of React Native with the system's look, so that it can be dragged and
    a screen reader can be sent to it. */
export function Round({ icon, label, onPress, page, focus }: RoundProps) {
  const button = useRef<HostInstance>(null);
  useEffect(() => { if (focus && button.current) AccessibilityInfo.sendAccessibilityEvent(button.current, "focus"); }, [focus]);
  return (
    // Glass that is a little transparent is not drawn as glass any more, so there it grows, as the system's own does.
    <Pressable ref={button} accessibilityRole="button" accessibilityLabel={label} onPress={onPress} className="ios:active:scale-110 android:active:opacity-70">
      <View pointerEvents="none"><Face icon={icon} page={page} /></View>
    </Pressable>
  );
}
