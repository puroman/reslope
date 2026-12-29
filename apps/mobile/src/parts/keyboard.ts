import { useEffect, useState } from "react";
import { Keyboard, LayoutAnimation, Platform } from "react-native";

/** The height of the keyboard, 0 without one. It lies over the page, and on Android its height does not count what the system has below it.
    `along`: on an iPhone what ends above it moves with it, and not after it. */
export function useKeyboardHeight(along = false) {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const early = along && Platform.OS === "ios", change = (height: number, duration?: number) => {
      if (early && duration) LayoutAnimation.configureNext({ duration, update: { type: "keyboard" } });
      setHeight(height);
    };
    const events = [
      Keyboard.addListener(early ? "keyboardWillShow" : "keyboardDidShow", ({ duration, endCoordinates }) => change(endCoordinates.height, duration)),
      Keyboard.addListener(early ? "keyboardWillHide" : "keyboardDidHide", event => change(0, event?.duration)),
    ];
    return () => events.forEach(event => event.remove());
  }, [along]);
  return height;
}
