import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useData, type Library } from "@/data";
import { t } from "@/i18n";
import { ArtifactRow } from "@/parts/artifact-card";
import { useScrollSpace } from "@/parts/header";
import { Icon } from "@/parts/icon";
import { Pane } from "@/parts/pane";
import { endsOf, RowGap } from "@/parts/rows";
import { changesFor } from "@/pins";
import { Rows, useCard } from "@/screens/artifacts";

/** The server cuts a longer one there too. */
const longest = 200;
/** A person who types does not wait for each letter. */
const pause = 250;

/** What the person types, and the word that is asked for after a short pause. */
export function useWord(first = "") {
  const [text, setText] = useState(first), [word, setWord] = useState(first);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const type = (next: string, now = false) => {
    // By letters: half an emoji cannot be part of an address.
    const asked = [...next.trim()].slice(0, longest).join("");
    clearTimeout(timer.current);
    setText(next);
    if (now || !asked) setWord(asked);
    else timer.current = setTimeout(() => setWord(asked), pause);
    return asked;
  };
  return { text, word, type };
}

/** What the person finds in a library, or what they had last as long as there is no word. */
export const Search = ({ library, word, quiet, onWord }: { library: Library; word: string; quiet?: boolean; onWord: (word: string) => void }) =>
  word ? <Results library={library} word={word} quiet={quiet} /> : <Recent library={library} onWord={onWord} />;

/** Each word has a list of its own, so nothing of one can come below another. The last one stays until the next one has an answer. */
function Results({ library, word, quiet }: { library: Library; word: string; quiet?: boolean }) {
  const [ready, setReady] = useState(word);
  return [...new Set([ready, word])].map(each => (
    <Pane key={each} shown={each === ready}>
      <Rows library={library} where={{ q: each }} quiet={quiet} empty={{ title: t("No results for “{word}”", { word: each }) }} onAnswer={() => setReady(each)} />
    </Pane>
  ));
}

const Heading = ({ children }: { children: string }) => <Text accessibilityRole="header" className="px-4 pt-4 pb-1 text-[14px]/[20px] font-medium text-muted-foreground">{children}</Text>;

function Recent({ library, onWord }: { library: Library; onWord: (word: string) => void }) {
  const { recents } = useData(), { top, bottom } = useScrollSpace();
  const [{ opened, words }] = useState(() => recents(library));
  const { card, pins } = useCard(library);
  const changes = useMemo(() => changesFor(pins, false), [pins]), [, draw] = useReducer((times: number) => times + 1, 0);
  useEffect(() => pins.subscribe(draw), [pins]);
  return (
      <ScrollView className="flex-1" contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingTop: top, paddingBottom: bottom + 24 }}>
        {opened.length > 0 && <Heading>{t("Recently opened")}</Heading>}
        {changes.apply([], opened).items.map((artifact, index, all) => <View key={artifact.slug}>{index > 0 && <RowGap />}<ArtifactRow artifact={artifact} {...endsOf(index, all.length)} round={0} {...card} /></View>)}
        {words.length > 0 && <Heading>{t("Recent searches")}</Heading>}
        {words.map(word => (
          <Pressable key={word} accessibilityRole="button" onPress={() => onWord(word)} className="min-h-12 flex-row items-center gap-3 px-4 py-2 active:bg-bg-active">
            <Icon name="history" size={20} color="muted-foreground" />
            <Text numberOfLines={1} className="flex-1 text-[16px]/[22px] text-foreground">{word}</Text>
          </Pressable>
        ))}
      </ScrollView>
  );
}
