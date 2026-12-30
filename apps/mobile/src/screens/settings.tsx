import Constants from "expo-constants";
import { appearances, nameAmong, offlineLimits, tellApart, useData } from "@/data";
import { t } from "@/i18n";
import { Group, GroupedPage } from "@/parts/groups";
import { Header } from "@/parts/header";
import { bytesText } from "@/size";

/** Where the app's help and its issues are. */
const project = "https://github.com/puroman/reslope", help = "/blob/main/docs/PHONE.md", newIssue = "/issues/new";

export function Settings({ onAccount, onAddServer, onLicenses }: { onAccount: (id: string) => void; onAddServer: () => void; onLicenses: () => void }) {
  const { accounts: { libraries, current }, coverSettings, allowsHttp, setAllowsHttp, twoColumns, setTwoColumns, appearance, setAppearance, offlineLimit, setOfflineLimit, copies, openInBrowser } = useData();
  const outside = { hint: t("Opens in your browser") };
  const title = t("Illustrated covers");
  return (
    <>
      <Header title={t("Settings")} />
      <GroupedPage>
        <Group title={t("Servers")} rows={[
          ...libraries.map(library => ({ id: library.id, title: library.name, subtitle: tellApart(library, libraries), opens: "screen" as const, onPress: () => onAccount(library.id) })),
          { title: t("Add server"), icon: "add", kind: "action", onPress: onAddServer },
        ]} />
        <Group rows={[
          { title: t("Offline storage"), value: t("{used} of {limit}", { used: bytesText(copies.used()), limit: bytesText(offlineLimit) }), options: offlineLimits.map(bytesText), chosen: offlineLimits.indexOf(offlineLimit as 1073741824), onChoose: index => setOfflineLimit(offlineLimits[index]!) },
          { title: t("Library layout"), options: [t("Large covers"), t("Two columns")], chosen: Number(twoColumns), onChoose: index => setTwoColumns(index === 1) },
          { title: t("Appearance"), options: [t("System"), t("Light"), t("Dark")], chosen: appearances.indexOf(appearance), onChoose: index => setAppearance(appearances[index]!) },
        ]} />
        {current && <Group title={nameAmong(current, libraries)}
          rows={[coverSettings.allowed ? { title, on: coverSettings.enabled, onChange: coverSettings.setEnabled }
            : { title, subtitle: coverSettings.allowed === false ? t("Your administrator has turned off illustrated covers.") : t("Connect to this server to check whether illustrated covers are available.") }]}
          footer={coverSettings.temporary && coverSettings.allowed ? t("This phone can only keep your choice until you close the app.")
            : coverSettings.allowed ? t("Show illustrations when available in this library on this device. Turn off to see standard previews.") : t("Your library shows standard previews.")}
        />}
        <Group
          rows={[{ title: t("Allow unencrypted servers"), on: allowsHttp, onChange: setAllowsHttp }]}
          footer={t("Without encryption, anyone on the network between this phone and the server can read your pages and your sign-in.")}
        />
        <Group rows={[
          { title: t("Help"), ...outside, onPress: () => openInBrowser(project, help) },
          { title: t("Report a problem"), ...outside, onPress: () => openInBrowser(project, newIssue) },
          { title: t("Licenses"), opens: "screen", onPress: onLicenses },
        ]} footer={`Reslope ${Constants.expoConfig?.version ?? ""}`} />
      </GroupedPage>
    </>
  );
}
