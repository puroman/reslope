import { useEffect, useReducer, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { half, useData, type Folder, type Hit, type Library, type TemplateCard } from "@/data";
import { t } from "@/i18n";
import { ArtifactRow } from "@/parts/artifact-card";
import { useScrollSpace } from "@/parts/header";
import { FolderRow } from "@/parts/folder-row";
import { Icon } from "@/parts/icon";
import { Pane } from "@/parts/pane";
import { endsOf, RowGap } from "@/parts/rows";
import { TemplateRow } from "@/parts/template-row";
import { changesFor, type Pins } from "@/pins";
import { useCard } from "@/screens/artifacts";
import { useFeed, type Changes } from "@/screens/feed";
import { List } from "@/screens/list";

/** The server cuts a longer one at the same place. */
const longest = 200;
/** A person who types does not wait for each letter. */
const pause = 250;

/** What the person types, and the word that is asked for after a short pause. */
export function useWord(first = "") {
  const [text, setText] = useState(first), [word, setWord] = useState(first);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const type = (next: string, now = false) => {
    const asked = next.trim().slice(0, longest).replace(half, "");
    clearTimeout(timer.current);
    setText(next);
    if (now || !asked) setWord(asked);
    else timer.current = setTimeout(() => setWord(asked), pause);
    return asked;
  };
  return { text, word, type };
}

interface ResultsProps {
  library: Library;
  word: string;
  quiet?: boolean;
  onFolder: (folder: Folder) => void;
  onTemplate: (template: TemplateCard) => void;
  /** There is something to show: what was found, or why there is nothing. */
  onAnswer: () => void;
}

/** What the person finds in a library, or what they had last as long as there is no word. */
export const Search = ({ word, onWord, ...props }: Omit<ResultsProps, "onAnswer"> & { onWord: (word: string) => void }) =>
  word ? <Results {...props} word={word} /> : <Recent library={props.library} onWord={onWord} />;

/** Each word has a list of its own, so nothing of one can come below another. The last one with an answer stays until the next one has one. */
function Results({ word, ...props }: Omit<ResultsProps, "onAnswer">) {
  const [ready, setReady] = useState<string>();
  return [...new Set([ready ?? word, word])].map(each => (
    <Pane key={each} shown={each === (ready ?? word)}>
      <Everything {...props} word={each} onAnswer={() => setReady(each)} />
    </Pane>
  ));
}

/** The pins that the person changed, for the artifacts among what was found. */
function changesIn(pins: Pins): Changes<Hit> {
  const { apply, ...rest } = changesFor(pins, false);
  return { ...rest, apply(pinned, items) {
    const now = new Map(apply([], items.flatMap(each => each.kind === "artifact" ? [each.artifact] : [])).items.map(artifact => [artifact.slug, artifact]));
    return { pinned, items: items.map(each => each.kind === "artifact" ? { ...each, artifact: now.get(each.artifact.slug)! } : each) };
  } };
}

const keyOf = (found: Hit) => `${found.kind} ${found.kind === "artifact" ? found.artifact.slug : found.kind === "collection" ? found.folder.id : found.template.id}`;

/** Artifacts, collections and templates in the server's order. They are rows in every layout. */
function Everything({ library, word, quiet, onFolder, onTemplate, onAnswer }: ResultsProps) {
  const { search, rememberWord } = useData(), { pins, card } = useCard(library, word), { queue } = card, [changes] = useState(() => changesIn(pins));
  const feed = useFeed((page, signal) => search(library, word, page, signal), keyOf, changes), answered = Boolean(feed.pinned ?? feed.problem);
  const [look] = useState(() => ({ viewableItems }: { viewableItems: { item: Hit }[] }) => queue.look("list", viewableItems.flatMap(({ item }) => item.kind === "artifact" ? [item.artifact.slug] : item.kind === "template" ? [item.template.picture.slug] : [])));
  // Only the first answer counts.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (answered) onAnswer(); }, [answered]);
  const opens = <T,>(open: (what: T) => void) => (what: T) => { rememberWord(library, word); open(what); };
  return <List library={library} feed={feed} quiet={quiet} wide keyExtractor={keyOf} ItemSeparatorComponent={RowGap} onViewableItemsChanged={look} empty={{ title: t("No results for “{word}”", { word }) }}
    item={(found, ends) => found.kind === "artifact" ? <ArtifactRow artifact={found.artifact} {...ends} {...card} round={feed.round} />
      : found.kind === "collection" ? <FolderRow folder={found.folder} {...ends} onPress={opens(onFolder)} />
      : <TemplateRow template={found.template} {...ends} library={library} queue={queue} round={feed.round} onPress={opens(onTemplate)} />} />;
}

const Heading = ({ children }: { children: string }) => <Text accessibilityRole="header" className="px-4 pt-4 pb-1 text-sm font-medium text-muted-foreground">{children}</Text>;

function Recent({ library, onWord }: { library: Library; onWord: (word: string) => void }) {
  const { recents } = useData(), { top, bottom } = useScrollSpace();
  const [{ opened, words }] = useState(() => { const { opened, words } = recents(library); return { opened: opened.slice(0, 3), words }; });
  const { card, pins } = useCard(library);
  const [changes] = useState(() => {
    const later = changesFor(pins, false);
    // The rows have in them what is confirmed by now.
    later.asking()();
    return later;
  }), [, draw] = useReducer((times: number) => times + 1, 0);
  useEffect(() => pins.subscribe(draw), [pins]);
  return (
      <ScrollView className="flex-1" contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingTop: top, paddingBottom: bottom + 24 }}>
        {opened.length > 0 && <Heading>{t("Recently opened")}</Heading>}
        {changes.apply([], opened).items.map((artifact, index, all) => <View key={artifact.slug}>{index > 0 && <RowGap />}<ArtifactRow artifact={artifact} {...endsOf(index, all.length)} round={0} {...card} /></View>)}
        {words.length > 0 && <Heading>{t("Recent searches")}</Heading>}
        {words.map(word => (
          <Pressable key={word} accessibilityRole="button" onPress={() => onWord(word)} className="min-h-12 flex-row items-center gap-3 px-4 py-2 active:bg-bg-active">
            <Icon name="history" size={20} color="muted-foreground" />
            <Text numberOfLines={1} className="flex-1 text-base/5.5 text-foreground">{word}</Text>
          </Pressable>
        ))}
      </ScrollView>
  );
}
