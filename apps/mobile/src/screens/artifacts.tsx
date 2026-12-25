import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Platform, Pressable, RefreshControl, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useData, type Artifact, type Library } from "@/data";
import { t } from "@/i18n";
import { ArtifactCard, PinnedCard } from "@/parts/artifact-card";
import { Button } from "@/parts/button";
import { Centered } from "@/parts/centered";
import { coverQueue } from "@/parts/cover-queue";
import { useTopSpace } from "@/parts/header";
import { Message } from "@/parts/message";
import { useFeed } from "@/screens/feed";
import { useColors } from "@/theme";

const slugOf = ({ slug }: Artifact) => slug;
const Gap = () => <View className="h-5.5" />;

/** The artifacts of a library, newest first, with the pinned ones on a shelf above them. */
export function Artifacts({ library }: { library: Library }) {
  const { openInBrowser } = useData(), { name } = library;
  const { bottom } = useSafeAreaInsets(), top = useTopSpace(), colors = useColors();
  const space = Platform.OS === "ios" ? { top: 0, bottom: 0 } : { top, bottom };
  const { pinned, artifacts, next, refreshing, problem, stuck, missed, round, refresh, more, moreAgain, scrolled } = useFeed(library);
  const [read, setRead] = useState(0);
  const [queue] = useState(coverQueue);
  const [[lookAtList, lookAtShelf]] = useState(() => ["list", "shelf"].map(list => ({ viewableItems }: { viewableItems: { item: Artifact }[] }) => queue.look(list, viewableItems.map(({ item }) => item.slug))));
  const open = useCallback(({ page }: Artifact) => openInBrowser(library.baseUrl, page), [openInBrowser, library.baseUrl]);
  const card = { library, queue, round, onPress: open };
  const pull = <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} colors={[colors["accent-text"]]} progressBackgroundColor={colors.card} />;

  if (problem) {
    const again = <Button label={t("Try again")} busy={refreshing} onPress={() => void refresh()} />;
    return problem === "offline"
      ? <Centered icon="no-answer" title={t("{name} can’t be reached", { name })} text={t("Your phone may be offline, or the server may be down.")}>{again}</Centered>
      : <Centered kind="problem" icon="problem" title={t("{name} didn’t open", { name })} text={t("The server had a problem. Try again in a moment.")}>{again}</Centered>;
  }
  if (!pinned) return <Loading />;
  const message = missed > read && <Message key={missed} text={t("No answer from {name}", { name })} onDone={() => setRead(missed)} />;
  if (!pinned.length && !artifacts.length && next === undefined) return (
    <>
      <Centered icon="empty" title={t("Nothing here yet")} text={t("Publish from your agent, or share a file to Reslope from another app.")} refreshControl={pull} />
      {message}
    </>
  );
  return (
    <>
      <FlatList
        data={artifacts}
        keyExtractor={slugOf}
        renderItem={({ item }) => <ArtifactCard artifact={item} {...card} />}
        ItemSeparatorComponent={Gap}
        ListHeaderComponent={pinned.length ? (
          <View className="mb-5.5">
            <Text accessibilityRole="header" className="mb-2 text-[17px]/[22px] font-semibold text-foreground">{t("Pinned")}</Text>
            <FlatList horizontal className="-mx-4" contentContainerClassName="gap-3 px-4" showsHorizontalScrollIndicator={false} data={pinned} keyExtractor={slugOf}
              renderItem={({ item }) => <PinnedCard artifact={item} {...card} />} onViewableItemsChanged={lookAtShelf} />
          </View>
        ) : undefined}
        ListFooterComponent={next === undefined ? undefined : (
          <View className="min-h-18 items-center justify-center pt-5.5">
            {stuck ? (
              <Pressable accessibilityRole="button" onPress={() => void moreAgain()} className="min-h-12 flex-row flex-wrap items-center justify-center gap-x-1.5 active:opacity-60">
                <Text className="text-base text-text-secondary">{t("The rest didn’t load.")}</Text>
                <Text className="text-base font-medium text-foreground">{t("Try again")}</Text>
              </Pressable>
            ) : <ActivityIndicator accessibilityLabel={t("Loading…")} colorClassName="accent-text-secondary" />}
          </View>
        )}
        className="flex-1"
        contentContainerStyle={{ paddingTop: space.top + 14, paddingHorizontal: 16, paddingBottom: space.bottom + 24 }}
        // An iPhone puts the spinner below its header only if the system itself keeps that space free.
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={pull}
        onEndReached={() => void more()}
        onEndReachedThreshold={2}
        onViewableItemsChanged={lookAtList}
        onScroll={({ nativeEvent }) => scrolled(nativeEvent.contentOffset.y > 80)}
        scrollEventThrottle={100}
        initialNumToRender={4}
        maxToRenderPerBatch={4}
        windowSize={7}
      />
      {message}
    </>
  );
}

/** Nothing at first: most lists are there before anybody misses them. */
function Loading() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 500);
    return () => clearTimeout(timer);
  }, []);
  return <View className="flex-1 items-center justify-center">{slow && <ActivityIndicator accessibilityLabel={t("Loading…")} colorClassName="accent-text-secondary" />}</View>;
}
