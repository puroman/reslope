import { useMemo } from "react";
import { View } from "react-native";
import { isUsable, useData, type Folder, type Library } from "@/data";
import { t } from "@/i18n";
import { Kept } from "@/parts/artifact-card";
import { Button } from "@/parts/button";
import { Centered } from "@/parts/centered";
import { Header } from "@/parts/header";
import { Message } from "@/parts/message";
import { FolderArtifacts } from "@/screens/artifacts";
import { useFailedPin } from "@/screens/failed-pin";
import { useTemplateAccess } from "@/screens/templates";
import { useKeeping } from "@/screens/keeping";

/** One of the person's folders. */
export function FolderPage({ library, folder: { id, name }, onBack, onOffline, onTemplate }: { library: Library; folder: Pick<Folder, "id" | "name">; onBack: () => void; onOffline: () => void; onTemplate?: (slug: string) => void }) {
  const { cards, said: keeps, question } = useKeeping(library, onOffline), failed = useFailedPin(library), said = failed ? <Message {...failed} key={failed.key} /> : keeps;
  const { allowsHttp } = useData();
  const supported = useTemplateAccess(library, isUsable(library, allowsHttp) && Boolean(onTemplate));
  const kept = useMemo(() => supported && onTemplate ? { ...cards, onTemplate } : cards, [cards, supported, onTemplate]);
  return (
    <View className="flex-1 bg-background">
      <Header title={name} />
      <Kept value={kept}><FolderArtifacts library={library} folder={id} quiet={Boolean(said)} gone={(
        <Centered icon="folder-off" title={t("“{name}” was deleted", { name })} text={t("Its artifacts are still in your library, under All artifacts.")}>
          <Button label={t("Back to the library")} onPress={onBack} />
        </Centered>
      )} /></Kept>
      {said}
      {question}
    </View>
  );
}
