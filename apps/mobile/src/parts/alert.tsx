import { useEffect, useEffectEvent } from "react";
import { Alert as NativeAlert } from "react-native";
import { t } from "@/i18n";

export interface AlertProps {
  title: string;
  message: string;
  /** The label of the button beside Cancel. */
  action: string;
  /** The action takes something away. */
  danger?: boolean;
  onAction: () => void;
  onCancel: () => void;
  /** Android only. */
  testID?: string;
}

/** The system's alert with Cancel and one action. It opens when it is drawn, and again when it asks something else: leave
    it out in both callbacks. No code can close it, neither this one nor Expo's, so an answer to an old one does nothing. */
export function Alert({ title, message, action, danger, onAction, onCancel }: AlertProps) {
  const answer = useEffectEvent((agreed: boolean) => (agreed ? onAction : onCancel)());
  useEffect(() => {
    let current = true;
    NativeAlert.alert(title, message, [
      { text: t("Cancel"), style: "cancel", onPress: () => { if (current) answer(false); } },
      { text: action, style: danger ? "destructive" : "default", onPress: () => { if (current) answer(true); } },
    ]);
    return () => { current = false; };
  }, [title, message, action, danger]);
  return null;
}
