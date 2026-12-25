import { Snackbar, SnackbarHost, type SnackbarHostRef } from "@expo/ui/jetpack-compose";
import { useEffect, useRef } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useColors } from "@/theme";
import { Host } from "./host";
import type { MessageProps } from "./message";

/** Material's snackbar. TalkBack reads it when it appears. A host shows a new message only after the last one is over, so
    every text gets a host of its own. */
export const Message = (props: MessageProps) => <Snack key={`${props.stays}:${props.text}`} {...props} />;

function Snack({ text, action, above = 0, stays, onDone }: MessageProps) {
  const colors = useColors();
  const { bottom } = useSafeAreaInsets();
  const host = useRef<SnackbarHostRef>(null);
  useEffect(() => {
    let here = true;
    const show = (tries: number) => host.current?.showSnackbar({ message: text, actionLabel: action?.label, duration: stays ? "indefinite" : action ? "long" : "short" })
      .then(result => { if (here) (result === "actionPerformed" && action ? action.onPress : onDone)(); },
        // Compose has not drawn the host yet, as on a screen that opens with a message. After five seconds it never will.
        () => { if (here) { if (tries > 1) setTimeout(show, 50, tries - 1); else onDone(); } });
    void show(100);
    return () => { here = false; };
    // Once per message: a new callback does not show it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <Host matchContents={{ vertical: true }} style={{ position: "absolute", left: 0, right: 0, bottom: bottom + above }}>
      <SnackbarHost ref={host}>
        <Snackbar containerColor={colors.tooltip} contentColor={colors["on-tooltip"]} />
      </SnackbarHost>
    </Host>
  );
}
