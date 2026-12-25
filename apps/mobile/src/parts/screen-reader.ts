import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

/** Whether VoiceOver or TalkBack is on. */
export function useScreenReader() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let here = true;
    void AccessibilityInfo.isScreenReaderEnabled().then(now => { if (here) setOn(now); });
    const { remove } = AccessibilityInfo.addEventListener("screenReaderChanged", setOn);
    return () => { here = false; remove(); };
  }, []);
  return on;
}
