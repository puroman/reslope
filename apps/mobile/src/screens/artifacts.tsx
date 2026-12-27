import { shortAddress } from "@reslope/connections/check";
import { useCallback, useEffect, useState, type ReactElement, type ReactNode } from "react";
import { FlatList, Platform, Text, useWindowDimensions, View } from "react-native";
import { useData, type Artifact, type Folder, type Library, type Where } from "@/data";
import type { Copy } from "@/copies";
import { withoutGone } from "@/gone-folders";
import { t } from "@/i18n";
import { ArtifactCard, ArtifactRow, PinnedCard } from "@/parts/artifact-card";
import { Centered } from "@/parts/centered";
import { CopyRow } from "@/parts/copy-row";
import { coverQueue } from "@/parts/cover-queue";
import { FolderRow } from "@/parts/folder-row";
import { Pane } from "@/parts/pane";
import { rowClass, RowGap } from "@/parts/rows";
import { Tabs } from "@/parts/tabs";
import { changesFor, pinsOf } from "@/pins";
import { useFeed } from "@/screens/feed";
import { useCopies } from "@/screens/keeping";
import { List, type ListProps } from "@/screens/list";

const slugOf = ({ slug }: { slug: string }) => slug;
const idOf = ({ id }: Folder) => id;
/** Between two columns. */
const gap = 14;
const Gap = () => <View className="h-5.5" />;

/** The server's address as Settings shows it. */
const hostOf = ({ baseUrl, insecure }: Library) => shortAddress({ baseUrl, allowInsecureHttp: insecure });

/** What every list of artifacts gives to its cards: where they lead and what their menu does. With a `word` the person has found them. */
export function useCard(library: Library, word?: string) {
  const { openArtifact, rememberOpened, rememberWord, setPinned, share } = useData();
  const [pins] = useState(() => pinsOf(library.id)), [queue] = useState(coverQueue);
  const onPress = useCallback((artifact: Artifact) => {
    rememberOpened(library, artifact);
    if (word) rememberWord(library, word);
    openArtifact(artifact);
  }, [rememberOpened, rememberWord, openArtifact, library, word]);
  const onShare = useCallback(({ title, page }: Artifact) => share(title, library.baseUrl + page), [share, library.baseUrl]);
  const onPin = useCallback((artifact: Artifact) => void pins.set(artifact, !artifact.pinned, on => setPinned(library, artifact, on)), [pins, setPinned, library]);
  return { pins, card: { library, queue, onPress, onPin, onShare } };
}

/** The same with the list itself, and pictures first for those on the screen. */
function useCards(library: Library, where: Where = {}) {
  const { readArtifacts } = useData(), { pins, card } = useCard(library, where.q), { queue } = card;
  const [changes] = useState(() => changesFor(pins, !where.folder && !where.q));
  const feed = useFeed((page, signal) => readArtifacts(library, page, signal, where), slugOf, changes);
  const [[lookAtList, lookAtShelf]] = useState(() => ["list", "shelf"].map(list => ({ viewableItems }: { viewableItems: { item: Artifact }[] }) => queue.look(list, viewableItems.map(({ item }) => item.slug))));
  return { feed, lookAtList, lookAtShelf, card: { ...card, round: feed.round } };
}

/** The artifacts of a library, newest first, with the pinned ones on a shelf above them, and beside them the person's folders. If the list does not come, what
    the phone keeps of the library. */
export function Artifacts({ library, quiet, onFolder, onCopy }: { library: Library; quiet?: boolean; onFolder: (folder: Folder) => void; onCopy: (copy: Copy) => void }) {
  const { feed, lookAtList, lookAtShelf, card } = useCards(library), { pinned = [], items, next } = feed;
  const { twoColumns } = useData(), { width } = useWindowDimensions();
  // The last one of an odd number is as wide as the others.
  const half = twoColumns ? (width - 32 - gap) / 2 : undefined;
  const [tab, setTab] = useState(0);
  // The folders load when somebody first looks at them.
  const [visited, setVisited] = useState(false);
  // Without any artifact there is nothing to put into a folder either.
  const tabs = (pinned.length > 0 || items.length > 0 || next !== undefined)
    && <Tabs names={[t("All"), t("Folders")]} current={tab} onChange={index => { setTab(index); setVisited(true); }} />;
  const copies = useCopies([library])?.[0]?.copies;
  if (feed.problem && copies?.length) return (
    <List library={library} feed={{ ...feed, pinned: [], items: copies, problem: undefined }} quiet={quiet} wide keyExtractor={slugOf} ItemSeparatorComponent={RowGap} empty={{ title: "" }}
      tabs={<Text className="px-1 text-[15px]/[21px] text-text-secondary">{t(feed.problem === "offline" ? "{name} can’t be reached. These copies still open." : "{name} had a problem. These copies still open.", { name: library.name })}</Text>}
      item={(copy, ends) => <CopyRow library={library} copy={copy} queue={card.queue} onPress={() => onCopy(copy)} className={`${rowClass(ends)} py-3 android:py-2`} />} />
  );
  const inside = Platform.OS === "ios" && tabs, inFolders = Boolean(tabs) && tab === 1;
  return (
    <>
      {!inside && tabs}
      <View className="flex-1">
        <Pane shown={!inFolders}>
          <List key={half ? "two" : "one"} library={library} feed={feed} tabs={inside} quiet={quiet} keyExtractor={slugOf}
            item={artifact => half ? <View style={{ width: half }}><ArtifactCard artifact={artifact} half {...card} /></View> : <ArtifactCard artifact={artifact} {...card} />}
            {...(half && { numColumns: 2, columnWrapperStyle: { gap } })}
            ItemSeparatorComponent={Gap} onViewableItemsChanged={lookAtList}
            empty={pull => <Centered icon="empty" title={t("Nothing here yet")} text={t("Publish from your agent, or in the browser at {host}.", { host: hostOf(library) })} refreshControl={pull} />}
            shelf={pinned.length > 0 && (
              <View className="mb-5.5">
                <Text accessibilityRole="header" className="mb-2 text-[17px]/[22px] font-semibold text-foreground">{t("Pinned")}</Text>
                <FlatList horizontal className="-mx-4" contentContainerClassName="gap-3 px-4" showsHorizontalScrollIndicator={false} data={pinned} keyExtractor={slugOf}
                  renderItem={({ item }) => <PinnedCard artifact={item} {...card} />} onViewableItemsChanged={lookAtShelf} />
              </View>
            )} />
        </Pane>
        {visited && <Pane shown={inFolders}><Folders library={library} tabs={inside} quiet={quiet} onFolder={onFolder} /></Pane>}
      </View>
    </>
  );
}

function Folders({ library, tabs, quiet, onFolder }: { library: Library; tabs: ReactNode; quiet?: boolean; onFolder: (folder: Folder) => void }) {
  const { readFolders } = useData();
  const feed = useFeed((_, signal) => readFolders(library, signal), idOf, withoutGone);
  return <List library={library} feed={feed} tabs={tabs} quiet={quiet} wide keyExtractor={idOf} ItemSeparatorComponent={RowGap} empty={{ title: t("No folders yet"), text: t("You can create them at {host}", { host: hostOf(library) }) }}
    item={(folder, ends) => <FolderRow folder={folder} {...ends} onPress={onFolder} />} />;
}

interface RowsProps extends Pick<ListProps<Artifact>, "empty" | "quiet"> {
  library: Library;
  where: Where;
  /** Shown if the folder was deleted. */
  gone?: ReactElement;
  /** There is something to show: artifacts, or why there are none. */
  onAnswer?: () => void;
}

/** The artifacts in a part of the library, as rows. */
export function Rows({ library, where, quiet, empty, gone, onAnswer }: RowsProps) {
  const { feed, lookAtList, card } = useCards(library, where), answered = Boolean(feed.pinned ?? feed.problem);
  // Only the first answer counts.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (answered) onAnswer?.(); }, [answered]);
  return <List library={library} feed={feed} quiet={quiet} wide keyExtractor={slugOf} ItemSeparatorComponent={RowGap} onViewableItemsChanged={lookAtList} empty={feed.gone && gone ? () => gone : empty}
    item={(artifact, ends) => <ArtifactRow artifact={artifact} {...ends} {...card} />} />;
}

/** The artifacts in one folder. */
export const FolderArtifacts = ({ library, folder, quiet, gone }: { library: Library; folder: string; quiet?: boolean; gone: ReactElement }) =>
  <Rows library={library} where={{ folder }} quiet={quiet} gone={gone} empty={{ title: t("This folder is empty"), text: t("You can add artifacts to it at {host}", { host: hostOf(library) }) }} />;
