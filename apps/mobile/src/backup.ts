import { requireNativeModule } from "expo";
import type { Directory } from "expo-file-system";
import { Platform } from "react-native";

/** Keeps a folder and all that comes into it out of an iPhone's backup, or throws. Android makes no backup of the app: `allowBackup` in `app.json`. */
export function leaveOutOfBackup(folder: Directory) {
  if (Platform.OS === "ios") requireNativeModule<{ leaveOut(folder: string): void }>("Backup").leaveOut(folder.uri);
}
