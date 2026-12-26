import { useEffect, useState } from "react";
import { Keyboard } from "react-native";

/** The height of Android's keyboard, 0 without one. It lies over the page, and its height does not count what the system has below it. */
export function useKeyboardHeight() {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const events = [
      Keyboard.addListener("keyboardDidShow", ({ endCoordinates }) => setHeight(endCoordinates.height)),
      Keyboard.addListener("keyboardDidHide", () => setHeight(0)),
    ];
    return () => events.forEach(event => event.remove());
  }, []);
  return height;
}
