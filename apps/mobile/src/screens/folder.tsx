import { View } from "react-native";
import type { Folder, Library } from "@/data";
import { t } from "@/i18n";
import { Button } from "@/parts/button";
import { Centered } from "@/parts/centered";
import { Header } from "@/parts/header";
import { FolderArtifacts } from "@/screens/artifacts";
import { useFailedPin } from "@/screens/failed-pin";

/** One of the person's folders. */
export function FolderPage({ library, folder: { id, name }, onBack }: { library: Library; folder: Pick<Folder, "id" | "name">; onBack: () => void }) {
  const said = useFailedPin(library);
  return (
    <View className="flex-1 bg-background">
      <Header title={name} />
      <FolderArtifacts library={library} folder={id} quiet={Boolean(said)} gone={(
        <Centered icon="folder-off" title={t("“{name}” was deleted", { name })} text={t("Its artifacts are still in your library, under All.")}>
          <Button label={t("Back to the library")} onPress={onBack} />
        </Centered>
      )} />
      {said}
    </View>
  );
}
