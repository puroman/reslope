import { useEffect } from "react";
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

/** The system's alert with Cancel and one action. It opens when it is drawn: leave it out again in both callbacks. */
export function Alert({ title, message, action, danger, onAction, onCancel }: AlertProps) {
  useEffect(() => {
    NativeAlert.alert(title, message, [
      { text: t("Cancel"), style: "cancel", onPress: onCancel },
      { text: action, style: danger ? "destructive" : "default", onPress: onAction },
    ]);
    // Once per appearance: iOS closes the alert itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
