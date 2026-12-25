import { AlertDialog, Text, TextButton } from "@expo/ui/jetpack-compose";
import { testID as id, verticalScroll } from "@expo/ui/jetpack-compose/modifiers";
import { t } from "@/i18n";
import { useColors } from "@/theme";
import type { AlertProps } from "./alert";
import { Host } from "./host";

/** Material's dialog. React Native's own alert is the older Android one, without the theme. */
export function Alert({ open, title, message, action, danger, onAction, onCancel, testID }: AlertProps) {
  const colors = useColors();
  if (!open) return null;
  return (
    <Host style={{ position: "absolute" }} matchContents>
      <AlertDialog onDismissRequest={onCancel} modifiers={testID ? [id(testID)] : undefined}>
        <AlertDialog.Title><Text style={{ typography: "headlineSmall" }}>{title}</Text></AlertDialog.Title>
        <AlertDialog.Text><Text style={{ fontSize: 16, lineHeight: 24 }} modifiers={[verticalScroll()]}>{message}</Text></AlertDialog.Text>
        <AlertDialog.DismissButton><TextButton onClick={onCancel}><Text style={{ typography: "labelLarge" }}>{t("Cancel")}</Text></TextButton></AlertDialog.DismissButton>
        <AlertDialog.ConfirmButton>
          <TextButton onClick={onAction} colors={danger ? { contentColor: colors.destructive } : undefined}><Text style={{ typography: "labelLarge" }}>{action}</Text></TextButton>
        </AlertDialog.ConfirmButton>
      </AlertDialog>
    </Host>
  );
}
