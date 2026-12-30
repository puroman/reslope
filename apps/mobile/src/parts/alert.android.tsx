import { AlertDialog, Text, TextButton } from "@expo/ui/jetpack-compose";
import { verticalScroll } from "@expo/ui/jetpack-compose/modifiers";
import { t } from "@/i18n";
import { useColors } from "@/theme";
import type { AlertProps } from "./alert";
import { useBusy } from "./busy";
import { Host } from "./host";

/** Material's dialog. React Native's own alert is the older Android one, without the theme. */
export function Alert({ open, title, message, action, cancel = t("Cancel"), danger, onAction, onCancel }: AlertProps) {
  useBusy(open);
  const colors = useColors();
  if (!open) return null;
  return (
    <Host style={{ position: "absolute" }} matchContents>
      <AlertDialog onDismissRequest={onCancel}>
        <AlertDialog.Title><Text style={{ typography: "headlineSmall" }}>{title}</Text></AlertDialog.Title>
        <AlertDialog.Text><Text style={{ fontSize: 16, lineHeight: 24 }} modifiers={[verticalScroll()]}>{message}</Text></AlertDialog.Text>
        <AlertDialog.DismissButton><TextButton onClick={onCancel}><Text style={{ typography: "labelLarge" }}>{cancel}</Text></TextButton></AlertDialog.DismissButton>
        <AlertDialog.ConfirmButton>
          <TextButton onClick={onAction} colors={danger ? { contentColor: colors.destructive } : undefined}><Text style={{ typography: "labelLarge" }}>{action}</Text></TextButton>
        </AlertDialog.ConfirmButton>
      </AlertDialog>
    </Host>
  );
}
