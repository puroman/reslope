import { useState } from "react";
import { Pressable, View } from "react-native";
import type { IconName } from "./icons";
import { Surface, SurfaceIcon, type PageBehind } from "./surface";

export interface RoundProps {
  icon: IconName;
  /** What it says to a screen reader. */
  label: string;
  onPress: () => void;
  page?: PageBehind;
}

/** One round button that floats over a page. */
export function Round({ icon, label, onPress, page }: RoundProps) {
  const [pressed, setPressed] = useState(false);
  return (
    // Glass that is a little transparent is not drawn as glass any more, so there it grows, as the system's own does.
    <View className={pressed ? "ios:scale-110 android:opacity-60" : ""}>
      <Surface page={page} />
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} onPressIn={() => setPressed(true)} onPressOut={() => setPressed(false)}><SurfaceIcon icon={icon} page={page} /></Pressable>
    </View>
  );
}
