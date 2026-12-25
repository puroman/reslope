import { useCallback, useState, type ReactNode } from "react";
import { FlatList, Platform, Text, View } from "react-native";
import { useData, type Artifact, type Folder, type Library } from "@/data";
import { t } from "@/i18n";
import { ArtifactCard, ArtifactRow, PinnedCard } from "@/parts/artifact-card";
import { Centered } from "@/parts/centered";
import { coverQueue } from "@/parts/cover-queue";
import { FolderGap, FolderRow } from "@/parts/folder-row";
import { Line } from "@/parts/line";
import { Tabs } from "@/parts/tabs";
import { useFeed } from "@/screens/feed";
import { List } from "@/screens/list";

const slugOf = ({ slug }: Artifact) => slug;
const idOf = ({ id }: Folder) => id;
const Gap = () => <View className="h-5.5" />;

/** What every list of artifacts gives to its cards: where they lead, and pictures for those on the screen. */
function useCards(library: Library, folder?: string) {
  const { openInBrowser, readArtifacts } = useData();
  const feed = useFeed((page, signal) => readArtifacts(library, page, signal, folder), slugOf);
  const [queue] = useState(coverQueue);
  const [[lookAtList, lookAtShelf]] = useState(() => ["list", "shelf"].map(list => ({ viewableItems }: { viewableItems: { item: Artifact }[] }) => queue.look(list, viewableItems.map(({ item }) => item.slug))));
  const onPress = useCallback(({ page }: Artifact) => openInBrowser(library.baseUrl, page), [openInBrowser, library.baseUrl]);
  return { feed, lookAtList, lookAtShelf, card: { library, queue, round: feed.round, onPress } };
}

/** The artifacts of a library, newest first, with the pinned ones on a shelf above them, and beside them the person's folders. */
export function Artifacts({ library, onFolder }: { library: Library; onFolder: (folder: Folder) => void }) {
  const { feed, lookAtList, lookAtShelf, card } = useCards(library), { pinned = [], items, next } = feed;
  const [tab, setTab] = useState(0);
  // The folders load when somebody first looks at them.
  const [visited, setVisited] = useState(false);
  // Without any artifact there is nothing to put into a folder either.
  const tabs = (pinned.length > 0 || items.length > 0 || next !== undefined)
    && <Tabs names={[t("All"), t("Folders")]} current={tab} onChange={index => { setTab(index); setVisited(true); }} />;
  const inside = Platform.OS === "ios" && tabs;
  return (
    <>
      {!inside && tabs}
      <View className="flex-1">
        <Pane shown={!tabs || tab === 0}>
          <List library={library} feed={feed} tabs={inside} keyExtractor={slugOf} item={artifact => <ArtifactCard artifact={artifact} {...card} />}
            ItemSeparatorComponent={Gap} onViewableItemsChanged={lookAtList}
            empty={pull => <Centered icon="empty" title={t("Nothing here yet")} text={t("Publish from your agent, or share a file to Reslope from another app.")} refreshControl={pull} />}
            shelf={pinned.length > 0 && (
              <View className="mb-5.5">
                <Text accessibilityRole="header" className="mb-2 text-[17px]/[22px] font-semibold text-foreground">{t("Pinned")}</Text>
                <FlatList horizontal className="-mx-4" contentContainerClassName="gap-3 px-4" showsHorizontalScrollIndicator={false} data={pinned} keyExtractor={slugOf}
                  renderItem={({ item }) => <PinnedCard artifact={item} {...card} />} onViewableItemsChanged={lookAtShelf} />
              </View>
            )} />
        </Pane>
        {visited && <Pane shown={Boolean(tabs) && tab === 1}><Folders library={library} tabs={inside} onFolder={onFolder} /></Pane>}
      </View>
    </>
  );
}

/** One of the lists. The other one stays below, unseen, so that it is where the person left it. */
const Pane = ({ shown, children }: { shown: boolean; children: ReactNode }) =>
  <View aria-hidden={!shown} pointerEvents={shown ? "auto" : "none"} className={`absolute inset-0 ${shown ? "" : "opacity-0"}`}>{children}</View>;

function Folders({ library, tabs, onFolder }: { library: Library; tabs: ReactNode; onFolder: (folder: Folder) => void }) {
  const { readFolders } = useData();
  const feed = useFeed((_, signal) => readFolders(library, signal), idOf), last = feed.items.length - 1;
  return <List library={library} feed={feed} tabs={tabs} wide keyExtractor={idOf} ItemSeparatorComponent={FolderGap} empty={t("No folders yet")}
    item={folder => <FolderRow folder={folder} first={folder === feed.items[0]} last={folder === feed.items[last]} onPress={onFolder} />} />;
}

/** The artifacts in one folder. */
export function FolderArtifacts({ library, folder }: { library: Library; folder: string }) {
  const { feed, lookAtList, card } = useCards(library, folder);
  return <List library={library} feed={feed} wide keyExtractor={slugOf} ItemSeparatorComponent={Line} onViewableItemsChanged={lookAtList} empty={t("Nothing in this folder yet")}
    item={artifact => <ArtifactRow artifact={artifact} {...card} />} />;
}
