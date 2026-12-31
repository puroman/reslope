import { shortAddress } from "@reslope/connections/check";
import { useCallback, useContext, useEffect, useRef, useState, type ReactElement } from "react";
import { FlatList, Text, useWindowDimensions, View } from "react-native";
import { useData, type Artifact, type Folder, type Library, type Where } from "@/data";
import type { Copy } from "@/copies";
import { withoutGone } from "@/gone-folders";
import { t } from "@/i18n";
import { ArtifactCard, ArtifactRow, Kept, PinnedCard } from "@/parts/artifact-card";
import { Centered } from "@/parts/centered";
import { CopyRow } from "@/parts/copy-row";
import { coverQueue } from "@/parts/cover-queue";
import { FolderRow } from "@/parts/folder-row";
import { Pane } from "@/parts/pane";
import { rowClass, RowGap } from "@/parts/rows";
import { Sidebar, type SidebarProps } from "@/screens/sidebar";
import { changesFor, pinsOf } from "@/pins";
import { useFeed } from "@/screens/feed";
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

/** Both destinations keep their scroll position. Collections load on the first visit, or to check existing shortcuts. */
export function Artifacts({ sidebar, quiet, onCopy }: { sidebar: SidebarProps; quiet?: boolean; onCopy: (copy: Copy) => void }) {
  const { library, inCollections, onFolder } = sidebar, { copies, collectionPins, keepIcons, keptIcon } = useData();
  const { feed, lookAtList, lookAtShelf, card } = useCards(library);
  const [collections, setCollections] = useState(() => collectionPins(library));
  const [visited, setVisited] = useState(collections.length > 0);
  if (!visited && inCollections) setVisited(true);
  const save = useCallback((next: Folder[]) => setCollections(collectionPins(library, next)), [collectionPins, library]);
  const [local, setLocal] = useState<Artifact[]>([]);
  const prepared = useRef<string>(undefined);
  useEffect(() => {
    if (feed.pinned) {
      if (feed.partialPins || pinsOf(library.id).wishes().some(wish => wish.running)) return;
      keepIcons(library, feed.pinned);
      // The next page creates another array. Only a refresh or different pins should restart the downloads.
      const key = JSON.stringify([library.id, feed.round, feed.pinned.map(({ slug, title, updatedAt, page }) => [slug, title, updatedAt, page])]);
      if (key === prepared.current) return;
      prepared.current = key;
      void copies.prepare(library, feed.pinned);
      return;
    }
    let here = true;
    void copies.pins(library).then(found => {
      if (here) setLocal(found.map(({ slug, title, kind, cover, version, pin }) => {
        const artifact: Artifact = {
          slug, title, kind, cover, own: false, pinned: true, updatedAt: pin!.updatedAt, official: !!pin!.version,
          page: `/s/${slug}${pin!.version ? `?version=${encodeURIComponent(pin!.version)}` : ""}`,
        }, withIcon = { ...artifact, icon: version };
        return keptIcon(library, withIcon) ? withIcon : artifact;
      }));
    }).catch(() => {});
    return () => { here = false; };
  }, [library, copies, keepIcons, keptIcon, feed.pinned, feed.partialPins, feed.round]);
  const pinned = feed.pinned ?? local;
  return (
    <>
      <Sidebar {...sidebar} pins={pinned} collections={collections} />
      <Pane shown={!inCollections}>
        <All library={library} {...{ feed, card, lookAtList, lookAtShelf, quiet, onCopy }} />
      </Pane>
      {visited && <Pane shown={inCollections}><Folders library={library} quiet={quiet} onFolder={onFolder} pins={collections} save={save} /></Pane>}
    </>
  );
}

function All({ library, quiet, onCopy, feed, lookAtList, lookAtShelf, card }: ReturnType<typeof useCards> & {
  library: Library; quiet?: boolean; onCopy: (copy: Copy) => void;
}) {
  const { pinned = [] } = feed, { twoColumns } = useData(), { width } = useWindowDimensions();
  // The last one of an odd number is as wide as the others.
  const half = twoColumns ? (width - 32 - gap) / 2 : undefined;
  const copies = useContext(Kept)?.copies;
  if (feed.problem && copies?.length) return (
    <List library={library} feed={{ ...feed, pinned: [], items: copies, problem: undefined }} quiet={quiet} wide keyExtractor={slugOf} ItemSeparatorComponent={RowGap} empty={{ title: "" }}
      tabs={<Text className="px-1 text-[15px]/[21px] text-text-secondary">{t(feed.problem === "offline" ? "{name} can’t be reached. These copies still open." : "{name} had a problem. These copies still open.", { name: library.name })}</Text>}
      item={(copy, ends) => <CopyRow library={library} copy={copy} queue={card.queue} onPress={() => onCopy(copy)} className={`${rowClass(ends)} py-3 android:py-2`} />} />
  );
  return (
    <List key={half ? "two" : "one"} library={library} feed={feed} quiet={quiet} keyExtractor={slugOf}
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
  );
}

function Folders({ library, quiet, onFolder, pins, save }: {
  library: Library; quiet?: boolean; onFolder: (folder: Folder) => void; pins: Folder[]; save: (pins: Folder[]) => void;
}) {
  const { readFolders } = useData();
  const feed = useFeed((_, signal) => readFolders(library, signal), idOf, withoutGone);
  useEffect(() => {
    // Only a complete answer can rename or remove a pin. A connection failure leaves it alone.
    if (!feed.pinned || !pins.length) return;
    const latest = new Map(feed.items.map(folder => [folder.id, folder]));
    const next = pins.flatMap(({ id }) => latest.get(id) ?? []);
    if (next.length !== pins.length || next.some((folder, i) => folder !== pins[i])) save(next);
  }, [feed.items, feed.pinned, pins, save]);
  return <List library={library} feed={feed} quiet={quiet} wide keyExtractor={idOf} ItemSeparatorComponent={RowGap} empty={{ title: t("No collections yet"), text: t("You can create them at {host}", { host: hostOf(library) }) }}
    item={(folder, ends) => {
      const pinned = pins.some(each => each.id === folder.id);
      return <FolderRow folder={folder} {...ends} onPress={onFolder} pinned={pinned}
        onPin={() => save(pinned ? pins.filter(each => each.id !== folder.id) : [folder, ...pins])} />;
    }} />;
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
  <Rows library={library} where={{ folder }} quiet={quiet} gone={gone} empty={{ title: t("This collection is empty"), text: t("You can add artifacts to it at {host}", { host: hostOf(library) }) }} />;
