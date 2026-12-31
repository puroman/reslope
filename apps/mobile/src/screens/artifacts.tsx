import { shortAddress } from "@reslope/connections/check";
import { useCallback, useContext, useEffect, useRef, useState, type ReactElement } from "react";
import { FlatList, Text, useWindowDimensions, View } from "react-native";
import { useData, type Artifact, type Folder, type Layout, type Library, type Where } from "@/data";
import type { Copy } from "@/copies";
import type { Filter } from "@/filters";
import { withoutGone } from "@/gone-folders";
import { t } from "@/i18n";
import { ArtifactCard, ArtifactRow, Kept, PinnedCard } from "@/parts/artifact-card";
import { Centered } from "@/parts/centered";
import { CopyRow } from "@/parts/copy-row";
import { coverQueue } from "@/parts/cover-queue";
import { FolderCard, FolderRow } from "@/parts/folder-row";
import { useLayout } from "@/parts/layout-menu";
import { Pane } from "@/parts/pane";
import { rowClass, RowGap } from "@/parts/rows";
import { Sidebar, type SidebarProps } from "@/screens/sidebar";
import { changesFor, pinsOf } from "@/pins";
import { useFeed } from "@/screens/feed";
import { FilterLine, useFilterPins } from "@/screens/filters";
import { List, type ListProps } from "@/screens/list";

const slugOf = ({ slug }: { slug: string }) => slug;
const idOf = ({ id }: Folder) => id;
/** Between two columns. */
const gap = 14;
const Gap = () => <View className="h-5.5" />;

/** What a list in this layout gives to `List`. `cell` is around a card. */
function useArranged(layout: Layout) {
  const { width } = useWindowDimensions();
  // The last one of an odd number is as wide as the others.
  const cell = layout === "small" ? { width: (width - 32 - gap) / 2 } : undefined;
  return { cell, list: { key: layout, wide: layout === "table", ItemSeparatorComponent: layout === "table" ? RowGap : Gap, ...(cell && { numColumns: 2, columnWrapperStyle: { gap } }) } };
}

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
function useCards(library: Library, where: Where = {}, recent = false) {
  const { readArtifacts, recents } = useData(), { pins, card } = useCard(library, where.q), { queue } = card;
  const [changes] = useState(() => changesFor(pins, !recent && !where.folder && !where.q && !where.part && !where.tags?.length));
  const feed = useFeed((page, signal) => recent ? Promise.resolve({ ok: true, pinned: [], items: recents(library).opened, more: false }) : readArtifacts(library, page, signal, where), slugOf, changes);
  const [[lookAtList, lookAtShelf]] = useState(() => ["list", "shelf"].map(list => ({ viewableItems }: { viewableItems: { item: Artifact }[] }) => queue.look(list, viewableItems.map(({ item }) => item.slug))));
  return { feed, lookAtList, lookAtShelf, card: { ...card, round: feed.round } };
}

/** Both destinations keep their scroll position. Collections load on the first visit, or to check existing shortcuts. */
export function Artifacts({ sidebar, quiet, onCopy, onTags }: { sidebar: SidebarProps; quiet?: boolean; onCopy: (copy: Copy) => void; onTags: (place: "artifacts" | "collections", tags: string[]) => void }) {
  const { library, inCollections, onFolder, filter, onFilter } = sidebar, { copies, collectionPins, keepIcons, keptIcon } = useData();
  const { feed, lookAtList, lookAtShelf, card } = useCards(library);
  const [collections, setCollections] = useState(() => collectionPins(library));
  const { pins: filters, save: saveFilters } = useFilterPins(library), [visited, setVisited] = useState(collections.length > 0 || filters.some(({ folder }) => folder));
  useEffect(() => { if (feed.tags) onTags("artifacts", feed.tags); }, [feed.tags, onTags]);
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
      <Pane shown={!inCollections && !filter}>
        <All library={library} {...{ feed, card, lookAtList, lookAtShelf, quiet, onCopy }} />
      </Pane>
      {filter && !inCollections && <Pane shown><Narrowed library={library} view="artifacts" filter={filter} onFilter={onFilter} quiet={quiet} /></Pane>}
      {visited && <Pane shown={inCollections}><Folders library={library} quiet={quiet} onFolder={onFolder} pins={collections} save={save} filters={filters} saveFilters={saveFilters} filter={inCollections ? filter : undefined} onFilter={onFilter} onTags={onTags} /></Pane>}
    </>
  );
}

function All({ library, quiet, onCopy, feed, lookAtList, lookAtShelf, card }: ReturnType<typeof useCards> & {
  library: Library; quiet?: boolean; onCopy: (copy: Copy) => void;
}) {
  const { pinned = [] } = feed, layout = useLayout("artifacts");
  const copies = useContext(Kept)?.copies;
  if (feed.problem && copies?.length) return (
    <List library={library} feed={{ ...feed, pinned: [], items: copies, problem: undefined }} quiet={quiet} wide keyExtractor={slugOf} ItemSeparatorComponent={RowGap} empty={{ title: "" }}
      tabs={<Text className="px-1 text-md/5.25 text-text-secondary">{t(feed.problem === "offline" ? "{name} can’t be reached. These copies still open." : "{name} had a problem. These copies still open.", { name: library.name })}</Text>}
      item={(copy, ends) => <CopyRow library={library} copy={copy} queue={card.queue} onPress={() => onCopy(copy)} className={`${rowClass(ends)} py-3 android:py-2`} />} />
  );
  return (
    <Arranged layout={layout} library={library} feed={feed} quiet={quiet} card={card} onViewableItemsChanged={lookAtList}
      empty={pull => <Centered icon="empty" title={t("Nothing here yet")} text={t("Publish from your agent, or in the browser at {host}.", { host: hostOf(library) })} refreshControl={pull} />}
      shelf={pinned.length > 0 && (
        <View className={`mb-5.5 ${layout === "table" ? "px-4" : ""}`}>
          <Text accessibilityRole="header" className="mb-2 text-lg/5.5 font-semibold text-foreground">{t("Pinned")}</Text>
          {/* The list cuts off what is outside of it, so it has room for the shadows. */}
          <FlatList horizontal className="-mx-4 -mt-3 -mb-5" contentContainerClassName="gap-3 px-4 pt-3 pb-5" showsHorizontalScrollIndicator={false} data={pinned} keyExtractor={slugOf}
            renderItem={({ item }) => <PinnedCard artifact={item} {...card} />} onViewableItemsChanged={lookAtShelf} />
        </View>
      )} />
  );
}

/** Artifacts in one of the three layouts. */
function Arranged({ layout, card, ...props }: Pick<ListProps<Artifact>, "library" | "feed" | "quiet" | "tabs" | "shelf" | "empty" | "onViewableItemsChanged"> & { layout: Layout; card: ReturnType<typeof useCards>["card"] }) {
  const { cell, list: { key, ...list } } = useArranged(layout);
  return <List key={key} {...props} {...list} keyExtractor={slugOf} item={(artifact, ends) => layout === "table" ? <ArtifactRow artifact={artifact} {...ends} {...card} />
    : <View style={cell}><ArtifactCard artifact={artifact} half={!!cell} {...card} /></View>} />;
}

function Folders({ library, quiet, onFolder, pins, save, filters, saveFilters, filter, onFilter, onTags }: Pick<SidebarProps, "library" | "onFolder" | "filter" | "onFilter"> & Pick<Parameters<typeof Artifacts>[0], "quiet" | "onTags"> & {
  pins: Folder[]; save: (pins: Folder[]) => void; filters: Filter[]; saveFilters: (pins: Filter[]) => void;
}) {
  const { readFolders, readPiles } = useData(), layout = useLayout("collections"), { cell, list: { key, ...list } } = useArranged(layout), [queue] = useState(coverQueue);
  const feed = useFeed((_, signal) => readFolders(library, signal), idOf, withoutGone);
  useEffect(() => {
    // Only a complete answer can rename or remove a pin. A connection failure leaves it alone.
    if (!feed.pinned) return;
    const latest = new Map(feed.items.map(folder => [folder.id, folder]));
    const next = pins.flatMap(({ id }) => latest.get(id) ?? []);
    if (next.length !== pins.length || next.some((folder, i) => folder !== pins[i])) save(next);
    const kept = filters.flatMap(each => {
      const folder = each.folder && latest.get(each.folder.id);
      return !each.folder || folder?.name === each.folder.name ? [each] : folder ? [{ ...each, folder: { id: folder.id, name: folder.name } }] : [];
    });
    if (kept.length !== filters.length || kept.some((each, i) => each !== filters[i])) saveFilters(kept);
  }, [feed.items, feed.pinned, pins, save, filters, saveFilters]);
  useEffect(() => { if (feed.pinned) onTags("collections", feed.items.flatMap(({ tags = [] }) => tags)); }, [feed.items, feed.pinned, onTags]);
  // Rows have no pictures. The old piles stay until the new ones are there.
  const [piles, setPiles] = useState<Map<string, Artifact[]>>(), pictured = layout !== "table" && feed.items.some(({ count }) => count);
  useEffect(() => {
    if (!pictured) return;
    const stop = new AbortController();
    void readPiles(library, stop.signal).then(next => { if (!stop.signal.aborted) setPiles(old => next ?? old ?? new Map()); });
    return () => stop.abort();
  }, [readPiles, library, pictured, feed.round]);
  const shown = filter ? { ...feed, items: feed.items.filter(({ tags = [] }) => filter.tags.every(tag => tags.includes(tag))) } : feed;
  return <List key={key} {...list} library={library} feed={shown} quiet={quiet} keyExtractor={idOf} tabs={filter && <FilterLine library={library} filter={filter} onFilter={onFilter} />} empty={filter ? { title: t("Nothing found"), text: t("No collection has these tags.") } : { title: t("No collections yet"), text: t("You can create them at {host}", { host: hostOf(library) }) }}
    item={(folder, ends) => {
      const pinned = pins.some(each => each.id === folder.id);
      const what = { folder, onPress: onFolder, pinned, onPin: () => save(pinned ? pins.filter(each => each.id !== folder.id) : [folder, ...pins]) };
      return layout === "table" ? <FolderRow {...what} {...ends} /> : <View style={cell}><FolderCard {...what} half={!!cell} library={library} queue={queue} round={feed.round} pile={piles?.get(folder.id)} waits={!piles} /></View>;
    }} />;
}

interface RowsProps extends Pick<ListProps<Artifact>, "empty" | "quiet" | "tabs"> {
  library: Library;
  where: Where;
  /** What the person opened last, in place of an answer from the server. */
  recent?: boolean;
  onTags?: (tags: string[]) => void;
  /** Shown if the folder was deleted. */
  gone?: ReactElement;
  /** Found artifacts are rows in every layout. */
  layout?: Layout;
  /** There is something to show: artifacts, or why there are none. */
  onAnswer?: () => void;
}

/** The artifacts in a part of the library. */
export function Rows({ library, where, recent, layout = "table", quiet, tabs, empty, gone, onAnswer, onTags }: RowsProps) {
  const { feed, lookAtList, card } = useCards(library, where, recent), answered = Boolean(feed.pinned ?? feed.problem);
  // Only the first answer counts.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (answered) onAnswer?.(); }, [answered]);
  useEffect(() => { if (feed.tags) onTags?.(feed.tags); }, [feed.tags, onTags]);
  return <Arranged layout={layout} library={library} feed={feed} quiet={quiet} card={card} tabs={tabs} onViewableItemsChanged={lookAtList} empty={feed.gone && gone ? () => gone : empty} />;
}

/** What a filter lets through. The whole list stays below it, where the person left it. */
export function Narrowed({ library, view, filter, onFilter, quiet, gone }: Pick<RowsProps, "library" | "quiet" | "gone"> & { view: string; filter: Filter; onFilter: (next?: Filter) => void }) {
  const { part, tags, folder } = filter, recent = part === "recent";
  return <Rows key={JSON.stringify([part, tags])} library={library} recent={recent} where={{ folder: folder?.id, tags, ...(part && part !== "recent" && { part }) }} layout={useLayout(view)} quiet={quiet} gone={gone}
    tabs={<FilterLine library={library} filter={filter} onFilter={onFilter} />} empty={recent ? { title: t("Nothing here yet"), text: t("Artifacts you open on this phone appear here.") } : { title: t("Nothing found"), text: t("No artifact matches these filters.") }} />;
}

/** The artifacts in one folder. */
export const FolderArtifacts = ({ library, folder, quiet, gone, onTags }: Pick<RowsProps, "library" | "quiet" | "onTags"> & { folder: string; gone: ReactElement }) =>
  <Rows library={library} where={{ folder }} onTags={onTags} layout={useLayout(folder)} quiet={quiet} gone={gone} empty={{ title: t("This collection is empty"), text: t("You can add artifacts to it at {host}", { host: hostOf(library) }) }} />;
