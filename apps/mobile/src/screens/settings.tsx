import Constants from "expo-constants";
import { appearances, layouts, offlineLimits, tellApart, useData } from "@/data";
import { t } from "@/i18n";
import { Group, GroupedPage } from "@/parts/groups";
import { ServerMark } from "@/parts/identity";
import { Header } from "@/parts/header";
import { bytesText } from "@/size";

/** Where the app's help and its issues are. */
const project = "https://github.com/puroman/reslope", help = "/blob/main/docs/PHONE.md", newIssue = "/issues/new";

/** The release, the build from the store, and the update over the air that runs in it. */
function versionText(made?: Date) {
  const build = Constants.platform?.ios?.buildNumber;
  // Asked for both at once, some systems put "at" between them.
  const date = made && [made.toLocaleDateString("en-GB", { day: "numeric", month: "short" }), made.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })].join(", ");
  return `Reslope ${Constants.expoConfig?.version ?? ""}${build ? ` (${build})` : ""}${date ? ` · ${t("Update {date}", { date })}` : ""}`;
}

export function Settings({ onAccount, onAddServer, onLicenses }: { onAccount: (id: string) => void; onAddServer: () => void; onLicenses: () => void }) {
  const { accounts: { libraries, looks }, allowsHttp, setAllowsHttp, layout, setLayout, appearance, setAppearance, offlineLimit, setOfflineLimit, copies, openInBrowser, appUpdate, restart } = useData();
  const outside = { hint: t("Opens in your browser") };
  return (
    <>
      <Header title={t("Settings")} />
      <GroupedPage>
        {appUpdate.ready && <Group rows={[{ title: t("Update ready"), value: t("Restart"), kind: "action", onPress: restart }]} />}
        <Group title={t("Servers")} rows={[
          ...libraries.map(library => {
            const look = looks?.get(library.baseUrl);
            return { id: library.id, title: library.name, leading: look && <ServerMark look={look} />, subtitle: tellApart(library, libraries), opens: "screen" as const, onPress: () => onAccount(library.id) };
          }),
          { title: t("Add server"), icon: "add", kind: "action", onPress: onAddServer },
        ]} />
        <Group rows={[
          { title: t("Offline storage"), value: t("{used} of {limit}", { used: bytesText(copies.used()), limit: bytesText(offlineLimit) }), options: offlineLimits.map(bytesText), chosen: offlineLimits.indexOf(offlineLimit as 1073741824), onChoose: index => setOfflineLimit(offlineLimits[index]!) },
          { title: t("Default layout"), options: [t("Large grid"), t("Small grid"), t("Table")], chosen: layouts.indexOf(layout), onChoose: index => setLayout(layouts[index]!) },
          { title: t("Appearance"), options: [t("System"), t("Light"), t("Dark")], chosen: appearances.indexOf(appearance), onChoose: index => setAppearance(appearances[index]!) },
        ]} />
        <Group
          rows={[{ title: t("Allow unencrypted servers"), on: allowsHttp, onChange: setAllowsHttp }]}
          footer={t("Without encryption, anyone on the network between this phone and the server can read your pages and your sign-in.")}
        />
        <Group rows={[
          { title: t("Help"), ...outside, onPress: () => openInBrowser(project, help) },
          { title: t("Report a problem"), ...outside, onPress: () => openInBrowser(project, newIssue) },
          { title: t("Licenses"), opens: "screen", onPress: onLicenses },
        ]} footer={versionText(appUpdate.made)} />
      </GroupedPage>
    </>
  );
}
