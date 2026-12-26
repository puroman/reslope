import type { CommentScope } from "@reslope/contracts/discussions/contracts";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text } from "react-native";
import type { Person } from "@/comment-answers";
import { t } from "@/i18n";
import { Initial } from "@/screens/comment-parts";

/** Who fits the name that is being typed, a moment after the last letter. Nobody without a name, an answer or somebody who fits. */
export function usePeople(ask: (scope: CommentScope, word: string) => Promise<Person[]>, scope: CommentScope | null, word?: string) {
  const [last, setLast] = useState<{ word: string; people: Person[] }>();
  useEffect(() => {
    if (word === undefined || !scope) return;
    let current = true;
    const timer = setTimeout(() => void ask(scope, word).catch(() => []).then(people => { if (current) setLast({ word, people }); }), 180);
    return () => { current = false; clearTimeout(timer); };
    // A thread that was read again has the same place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask, scope?.versionId, word]);
  if (word === undefined || !last) return [];
  // While the answer is on its way, the last one shows whoever still fits.
  return last.word === word ? last.people : last.people.filter(({ label }) => label.toLowerCase().includes(word.toLowerCase()));
}

/** Three of them at a time, above the field. A tap leaves the keyboard open. */
export const People = ({ people, onChoose }: { people: Person[]; onChoose: (person: Person) => void }) => (
  <ScrollView accessibilityLabel={t("People in this discussion")} keyboardShouldPersistTaps="always" nestedScrollEnabled className="max-h-[146px] grow-0 rounded-[14px] border border-border-field bg-card">
    {people.map(person => (
      <Pressable key={person.userId} accessibilityRole="button" accessibilityLabel={t("Mention {name}", { name: person.label })} onPress={() => onChoose(person)} className="min-h-12 flex-row items-center gap-3 px-3 active:bg-bg-active">
        <Initial id={person.userId} name={person.label} />
        <Text numberOfLines={1} className="shrink text-base text-foreground">{person.label}</Text>
      </Pressable>
    ))}
  </ScrollView>
);
