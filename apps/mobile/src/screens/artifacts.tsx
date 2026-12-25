import { shortAddress } from "@reslope/connections/check";
import { useFocusEffect } from "expo-router";
import { useCallback, useState, type ReactNode } from "react";
import { FlatList, PixelRatio, Platform, Text, useWindowDimensions, View } from "react-native";
import { useData, type Artifact, type Folder, type Library } from "@/data";
import { t } from "@/i18n";
import { ArtifactCard, ArtifactRow, PinnedCard } from "@/parts/artifact-card";
import { Centered } from "@/parts/centered";
import { coverQueue } from "@/parts/cover-queue";
import { FolderGap, FolderRow } from "@/parts/folder-row";
import { Line } from "@/parts/line";
import { Message } from "@/parts/message";
import { Tabs } from "@/parts/tabs";
import { changesFor, pinsOf } from "@/pins";
import { useFeed } from "@/screens/feed";
import { List } from "@/screens/list";

const slugOf = ({ slug }: Artifact) => slug;
const idOf = ({ id }: Folder) => id;
/** Between two columns. */
const gap = 14;
const Gap = () => <View className="h-5.5" />;

/** Leaves the message two lines at most. */
function short(title: string) {
  const letters = [...title], most = Math.floor(60 / PixelRatio.getFontScale());
  return letters.length > most ? `${letters.slice(0, most - 1).join("").trimEnd()}…` : title;
}

/** The server's address as Settings shows it. */
const hostOf = ({ baseUrl, insecure }: Library) => shortAddress({ baseUrl, allowInsecureHttp: insecure });

/** What every list of artifacts gives to its cards: where they lead, what their menu does, and pictures for those on the screen. */
function useCards(library: Library, folder?: string) {
  const { openInBrowser, readArtifacts, setPinned, share } = useData();
  const [pins] = useState(() => pinsOf(library.id)), [changes] = useState(() => changesFor(pins, folder === undefined));
  const feed = useFeed((page, signal) => readArtifacts(library, page, signal, folder), slugOf, changes);
  const [message, setMessage] = useState<{ text: string; key: number }>();
  const [queue] = useState(coverQueue);
  const [[lookAtList, lookAtShelf]] = useState(() => ["list", "shelf"].map(list => ({ viewableItems }: { viewableItems: { item: Artifact }[] }) => queue.look(list, viewableItems.map(({ item }) => item.slug))));
  const onPress = useCallback(({ page }: Artifact) => openInBrowser(library.baseUrl, page), [openInBrowser, library.baseUrl]);
  const onShare = useCallback(({ title, page }: Artifact) => share(title, library.baseUrl + page), [share, library.baseUrl]);
  const onPin = useCallback((artifact: Artifact) => void pins.set(artifact, !artifact.pinned, on => setPinned(library, artifact, on)), [pins, setPinned, library]);
  // Only the page on top says it: the one where the person pinned can be closed by then.
  useFocusEffect(useCallback(() => {
    const look = () => {
      const failed = pins.takeFailed(), title = failed && short(failed.artifact.title);
      if (title !== undefined) setMessage({ key: Date.now(), text: failed!.pinned ? t("Couldn’t pin “{title}”", { title }) : t("Couldn’t unpin “{title}”", { title }) });
    };
    look();
    return pins.subscribe(look);
  }, [pins]));
  return {
    feed, lookAtList, lookAtShelf, card: { library, queue, round: feed.round, onPress, onPin, onShare },
    said: message && <Message key={message.key} text={message.text} onDone={() => setMessage(undefined)} />,
  };
}

/** The artifacts of a library, newest first, with the pinned ones on a shelf above them, and beside them the person's folders. */
export function Artifacts({ library, onFolder }: { library: Library; onFolder: (folder: Folder) => void }) {
  const { feed, lookAtList, lookAtShelf, card, said } = useCards(library), { pinned = [], items, next } = feed;
  const { twoColumns } = useData(), { width } = useWindowDimensions();
  // The last one of an odd number is as wide as the others.
  const half = twoColumns ? (width - 32 - gap) / 2 : undefined;
  const [tab, setTab] = useState(0);
  // The folders load when somebody first looks at them.
  const [visited, setVisited] = useState(false);
  // Without any artifact there is nothing to put into a folder either.
  const tabs = (pinned.length > 0 || items.length > 0 || next !== undefined)
    && <Tabs names={[t("All"), t("Folders")]} current={tab} onChange={index => { setTab(index); setVisited(true); }} />;
  const inside = Platform.OS === "ios" && tabs, inFolders = Boolean(tabs) && tab === 1;
  return (
    <>
      {!inside && tabs}
      <View className="flex-1">
        <Pane shown={!inFolders}>
          <List key={half ? "two" : "one"} library={library} feed={feed} tabs={inside} quiet={Boolean(said)} keyExtractor={slugOf}
            item={artifact => half ? <View style={{ width: half }}><ArtifactCard artifact={artifact} half {...card} /></View> : <ArtifactCard artifact={artifact} {...card} />}
            {...(half && { numColumns: 2, columnWrapperStyle: { gap } })}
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
        {visited && <Pane shown={inFolders}><Folders library={library} tabs={inside} quiet={Boolean(said)} onFolder={onFolder} /></Pane>}
        {said}
      </View>
    </>
  );
}

/** One of the lists. The other one stays below, unseen, so that it is where the person left it. Without `collapsable` an iPhone
    takes the list out and puts it back each time, which moves it by the height of the header. */
const Pane = ({ shown, children }: { shown: boolean; children: ReactNode }) =>
  <View collapsable={false} aria-hidden={!shown} pointerEvents={shown ? "auto" : "none"} className={`absolute inset-0 ${shown ? "" : "opacity-0"}`}>{children}</View>;

function Folders({ library, tabs, quiet, onFolder }: { library: Library; tabs: ReactNode; quiet: boolean; onFolder: (folder: Folder) => void }) {
  const { readFolders } = useData();
  const feed = useFeed((_, signal) => readFolders(library, signal), idOf), last = feed.items.length - 1;
  return <List library={library} feed={feed} tabs={tabs} quiet={quiet} wide keyExtractor={idOf} ItemSeparatorComponent={FolderGap} empty={{ title: t("No folders yet"), text: t("You can create them at {host}", { host: hostOf(library) }) }}
    item={folder => <FolderRow folder={folder} first={folder === feed.items[0]} last={folder === feed.items[last]} onPress={onFolder} />} />;
}

/** The artifacts in one folder. */
export function FolderArtifacts({ library, folder }: { library: Library; folder: string }) {
  const { feed, lookAtList, card, said } = useCards(library, folder);
  return <><List library={library} feed={feed} quiet={Boolean(said)} wide keyExtractor={slugOf} ItemSeparatorComponent={Line} onViewableItemsChanged={lookAtList} empty={{ title: t("This folder is empty"), text: t("You can add artifacts to it at {host}", { host: hostOf(library) }) }}
    item={artifact => <ArtifactRow artifact={artifact} {...card} />} />{said}</>;
}
