import { draftKey, type Draft } from "@reslope/ui/comments/core/drafts";
import { useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "@/i18n";
import { Alert } from "@/parts/alert";
import { Icon } from "@/parts/icon";
import { oneLine, picturesOf } from "@/screens/comment-parts";
import type { createComments } from "@/screens/comments";

type Discussions = ReturnType<typeof createComments>;

/** What the person has begun to write under this artifact and not sent, above the comments. A tap goes on with it. `over`: there is nowhere to go on, and all of it can be copied. */
export function Drafts({ comments, drafts, onVisit, over = false }: { over?: boolean; comments: Pick<Discussions, "resume" | "discard">; drafts: Draft[]; onVisit?: Parameters<Discussions["resume"]>[1] }) {
  const [opening, setOpening] = useState<string>();
  /** Their thread is gone, and so nothing else shows the whole text, to be copied. */
  const [gone, setGone] = useState<readonly string[]>([]);
  /** It stays while its question closes: an iPhone still shows the words. */
  const [asked, setAsked] = useState<{ draft: Draft; open: boolean }>(), answer = () => setAsked(now => now && { ...now, open: false });
  async function open(draft: Draft, key: string) {
    setOpening(key);
    if (!await comments.resume(draft, onVisit)) setGone(all => [...all, key]);
    setOpening(undefined);
  }
  return (
    <View role="group" accessibilityLabel={t("Drafts")}>
      {drafts.map(draft => {
        const key = draftKey(draft), text = oneLine(draft.body) || picturesOf(draft) || "", whole = over || gone.includes(key), at = whole ? "items-start" : "items-center";
        return (
          <View key={key} className={`flex-row pr-2 ${at}`}>
            <Pressable accessibilityRole="button" accessibilityLabel={`${t("Draft")}, ${text}`} disabled={over || opening !== undefined} onPress={() => void open(draft, key)} className={`min-h-12 flex-1 flex-row gap-3 py-3 pl-5 active:opacity-60 ${at}`}>
              <View className="w-8 items-center">{opening === key ? <ActivityIndicator accessibilityLabel={t("Loading…")} colorClassName="accent-text-secondary" /> : <Icon name="edit" size={20} color="text-secondary" />}</View>
              {whole ? <View className="flex-1"><Text className="text-[15px]/[21px] font-medium text-foreground">{t("Draft")}</Text><Text selectable className="text-[15px]/[21px] text-text-secondary">{draft.body.trim() || text}</Text></View>
                : <Text numberOfLines={1} className="flex-1 text-[15px]/[21px] text-text-secondary"><Text className="font-medium text-foreground">{t("Draft")}</Text>{` · ${text}`}</Text>}
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={`${t("Discard draft")}, ${text}`} onPress={() => setAsked({ draft, open: true })} className="size-12 items-center justify-center active:opacity-60"><Icon name="close" size={18} color="text-secondary" /></Pressable>
          </View>
        );
      })}
      <Alert open={asked?.open ?? false} title={t("Discard this draft?")} message={t("You can’t undo this.")} action={t("Discard")} danger onCancel={answer} onAction={() => { answer(); if (asked) comments.discard(asked.draft); }} />
    </View>
  );
}

/** The same where the comments are not to be seen any more, and nothing if there is none. */
export function Left({ comments }: { comments: Discussions }) {
  const { begun = [] } = useSyncExternalStore(comments.subscribe, comments.now), { bottom } = useSafeAreaInsets();
  return begun.length > 0 && <ScrollView className="flex-1" contentContainerStyle={{ paddingBottom: bottom }}><Drafts comments={comments} drafts={begun} over /></ScrollView>;
}
