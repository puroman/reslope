import { Platform } from "react-native";
import { useData } from "@/data";
import { t } from "@/i18n";
import { Button } from "@/parts/button";
import { Centered } from "@/parts/centered";

/** The app could not read its list of accounts. The first screen would look as if they were gone. */
export function Unreadable() {
  const { accounts: { unreadable }, readAccounts } = useData();
  if (unreadable === "newer") {
    return <Centered icon="outdated" title={t("Update Reslope")} text={Platform.OS === "ios"
      ? t("A newer version of the app saved your libraries, so this version can’t open them. Nothing is lost. Get the update in the App Store.")
      : t("A newer version of the app saved your libraries, so this version can’t open them. Nothing is lost. Get the update in Google Play.")} />;
  }
  return (
    <Centered kind="problem" icon="problem" title={t("Your libraries didn’t open")} text={t("The app couldn’t read the list of servers saved on this phone. Your artifacts are still on the servers. Try again, or restart the phone.")}>
      <Button label={t("Try again")} onPress={readAccounts} />
    </Centered>
  );
}
