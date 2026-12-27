import { useRef, type ComponentRef, type ReactNode } from "react";
import { View } from "react-native";
import Swipeable from "react-native-gesture-handler/ReanimatedSwipeable";
import { Icon } from "./icon";
import type { IconName } from "./icons";

interface SwipeProps {
  icon: IconName;
  /** Nothing, and the row stays where it is. */
  onSwipe?: () => void;
  children: ReactNode;
}

/** A row that does one thing when a finger draws it to the right, and then goes back. Offer the same without a finger.
    The page around it is a `GestureHandlerRootView`. */
export function Swipe({ icon, onSwipe, children }: SwipeProps) {
  const row = useRef<ComponentRef<typeof Swipeable>>(null);
  return (
    <Swipeable ref={row} enabled={onSwipe !== undefined} overshootLeft={false} renderLeftActions={() => <View className="w-20 items-center justify-center bg-accent-subtle"><Icon name={icon} size={24} color="accent-text" /></View>}
      onSwipeableWillOpen={() => { onSwipe?.(); row.current?.close(); }}>
      <View className="bg-background">{children}</View>
    </Swipeable>
  );
}
