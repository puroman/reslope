import { Snackbar, SnackbarHost, type SnackbarHostRef } from "@expo/ui/jetpack-compose";
import { useEffect, useRef } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useColors } from "@/theme";
import { Host } from "./host";
import type { MessageProps } from "./message";

/** Material's snackbar. TalkBack reads it when it appears. */
export function Message({ text, action, above = 0, stays, onDone }: MessageProps) {
  const colors = useColors();
  const { bottom } = useSafeAreaInsets();
  const host = useRef<SnackbarHostRef>(null);
  useEffect(() => {
    let here = true;
    host.current?.showSnackbar({ message: text, actionLabel: action?.label, duration: stays ? "indefinite" : action ? "long" : "short" })
      .then(result => { if (here) (result === "actionPerformed" && action ? action.onPress : onDone)(); });
    return () => { here = false; };
    // Once per message: a new callback does not show it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, stays]);
  return (
    <Host matchContents={{ vertical: true }} style={{ position: "absolute", left: 0, right: 0, bottom: bottom + above }}>
      <SnackbarHost ref={host}>
        <Snackbar containerColor={colors.tooltip} contentColor={colors["on-tooltip"]} actionContentColor={colors["on-tooltip"]} />
      </SnackbarHost>
    </Host>
  );
}
