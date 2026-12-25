import Constants from "expo-constants";
import { tellApart, useData } from "@/data";
import { t } from "@/i18n";
import { Group, GroupedPage } from "@/parts/groups";
import { Header } from "@/parts/header";

export function Settings({ onAccount, onAddServer }: { onAccount: (id: string) => void; onAddServer: () => void }) {
  const { accounts: { libraries }, allowsHttp, setAllowsHttp, twoColumns, setTwoColumns } = useData();
  return (
    <>
      <Header title={t("Settings")} />
      <GroupedPage>
        <Group title={t("Servers")} rows={[
          ...libraries.map(library => ({ id: library.id, title: library.name, subtitle: tellApart(library, libraries), opens: "screen" as const, onPress: () => onAccount(library.id) })),
          { title: t("Add server"), icon: "add", kind: "action", onPress: onAddServer },
        ]} />
        <Group rows={[{ title: t("Library layout"), options: [t("Large covers"), t("Two columns")], chosen: Number(twoColumns), onChoose: index => setTwoColumns(index === 1) }]} />
        <Group
          rows={[{ title: t("Allow unencrypted servers"), on: allowsHttp, onChange: setAllowsHttp }]}
          footer={t("Without encryption, anyone on the network between this phone and the server can read your pages and your sign-in.")}
        />
        <Group rows={[]} footer={`Reslope ${Constants.expoConfig?.version ?? ""}`} />
      </GroupedPage>
    </>
  );
}
