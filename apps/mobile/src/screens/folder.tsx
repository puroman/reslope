import { useFocusEffect } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { View } from "react-native";
import { isUsable, useData, type Folder, type Library } from "@/data";
import type { Filter } from "@/filters";
import { t } from "@/i18n";
import { Kept } from "@/parts/artifact-card";
import { Button } from "@/parts/button";
import { Centered } from "@/parts/centered";
import { Header } from "@/parts/header";
import { Message } from "@/parts/message";
import { Pane } from "@/parts/pane";
import { FolderArtifacts, Narrowed } from "@/screens/artifacts";
import { useFailedPin } from "@/screens/failed-pin";
import { useListMenu } from "@/screens/filters";
import { useTemplateAccess } from "@/screens/templates";
import { useKeeping } from "@/screens/keeping";

/** One of the person's folders. */
export function FolderPage({ library, folder: { id, name: called }, narrowed, onBack, onOffline, onTemplate, onEdit }: { library: Library; folder: Pick<Folder, "id" | "name">; /** The filter that it opens with. */ narrowed?: Filter; onBack: () => void; onOffline: () => void; onTemplate?: (slug: string) => void; onEdit?: (folder: Folder) => void }) {
  const { cards, said: keeps, question } = useKeeping(library, onOffline), failed = useFailedPin(library), said = failed ? <Message {...failed} key={failed.key} /> : keeps;
  const { allowsHttp, readFolders } = useData();
  /** What the server says of it now: the route has only the name that it had. */
  const [now, setNow] = useState<Folder>(), name = now?.name ?? called;
  useFocusEffect(useCallback(() => {
    const stop = new AbortController();
    void readFolders(library, stop.signal).then(answer => { if (answer.ok && !stop.signal.aborted) setNow(answer.items.find(each => each.id === id)); });
    return () => stop.abort();
  }, [readFolders, library, id]));
  const supported = useTemplateAccess(library, isUsable(library, allowsHttp) && Boolean(onTemplate));
  const kept = useMemo(() => supported && onTemplate ? { ...cards, onTemplate } : cards, [cards, supported, onTemplate]);
  const [filter, onFilter] = useState(narrowed), [tags, onTags] = useState<string[]>([]);
  const display = useListMenu({ view: id, tags, where: { folder: { id, name } }, filter, onFilter });
  const gone = (
    <Centered icon="folder-off" title={t("“{name}” was deleted", { name })} text={t("Its artifacts are still in your library, under All artifacts.")}>
      <Button label={t("Back to the library")} onPress={onBack} />
    </Centered>
  );
  return (
    <View className="flex-1 bg-background">
      <Header title={name} display={display} more={now?.tags && onEdit && [{ title: t("Name and tags"), icon: "edit", onPress: () => onEdit(now) }]} />
      <Kept value={kept}>
        <View className="flex-1">
          <Pane shown={!filter}><FolderArtifacts library={library} folder={id} quiet={Boolean(said)} onTags={onTags} gone={gone} /></Pane>
          {filter && <Pane shown><Narrowed library={library} view={id} filter={filter} onFilter={onFilter} quiet={Boolean(said)} gone={gone} /></Pane>}
        </View>
      </Kept>
      {said}
      {question}
    </View>
  );
}
