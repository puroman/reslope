import { Alert as NativeAlert, Button, Host, Spacer, Text } from "@expo/ui/swift-ui";
import { t } from "@/i18n";
import { useBusy } from "./busy";

export interface AlertProps {
  /** Set it to false in both callbacks. */
  open: boolean;
  title: string;
  message: string;
  /** The label of the button beside the way out. */
  action: string;
  /** The way out, if there is nothing to cancel. */
  cancel?: string;
  /** The action takes something away. */
  danger?: boolean;
  onAction: () => void;
  onCancel: () => void;
}

/** The system's alert with a way out and one action. It closes with its screen, but stays open over another screen that is
    pushed on top. Keep it drawn while it is closed: iOS leaves an open one on the screen if only this part goes away.
    iOS also goes on showing the old text if the text changes while it is open. */
export function Alert({ open, title, message, action, cancel = t("Cancel"), danger, onAction, onCancel }: AlertProps) {
  useBusy(open);
  return (
    <Host style={{ position: "absolute" }} pointerEvents="none">
      <NativeAlert title={title} isPresented={open}>
        {/* SwiftUI shows an alert only from a view. */}
        <NativeAlert.Trigger><Spacer /></NativeAlert.Trigger>
        <NativeAlert.Message><Text>{message}</Text></NativeAlert.Message>
        <NativeAlert.Actions>
          <Button label={cancel} role="cancel" onPress={onCancel} />
          <Button label={action} role={danger ? "destructive" : "default"} onPress={onAction} />
        </NativeAlert.Actions>
      </NativeAlert>
    </Host>
  );
}
