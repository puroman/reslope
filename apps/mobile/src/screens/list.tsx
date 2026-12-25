import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, Text, View, type FlatListProps } from "react-native";
import type { Library } from "@/data";
import { t } from "@/i18n";
import { Button } from "@/parts/button";
import { Centered } from "@/parts/centered";
import { useScrollSpace, useTopSpace } from "@/parts/header";
import { Message } from "@/parts/message";
import { endsOf, type Ends } from "@/parts/rows";
import type { useFeed } from "@/screens/feed";
import { useColors } from "@/theme";

type Pull = ReactElement<React.ComponentProps<typeof RefreshControl>>;

export interface ListProps<T> extends Pick<FlatListProps<T>, "keyExtractor" | "ItemSeparatorComponent" | "onViewableItemsChanged" | "numColumns" | "columnWrapperStyle"> {
  library: Library;
  feed: ReturnType<typeof useFeed<T>>;
  /** Above the list's own content, also while there is no list. It scrolls with the list. */
  tabs?: ReactNode;
  /** Between the tabs and the first item. */
  shelf?: ReactNode;
  item: (item: T, ends: Ends) => ReactElement;
  /** The page of a list that has nothing in it: two short lines, or a page of its own that takes the pull to refresh. */
  empty: { title: string; text?: string } | ((pull: Pull) => ReactElement);
  /** The page says something at this moment, so the list's own short message waits. */
  quiet?: boolean;
  /** The rows bring their own space at the sides. */
  wide?: boolean;
}

const stay = { minIndexForVisible: 0 };

/** A list from a library with everything that can happen to it: it loads, it is empty, it does not come, its end does not come. */
export function List<T>({ library: { name }, feed, tabs, shelf, item, empty, quiet, wide, ...list }: ListProps<T>) {
  const top = useTopSpace(), space = useScrollSpace(), colors = useColors();
  const { pinned, items, next, long, refreshing, problem, stuck, missed, refresh, more, moreAgain, scrolled } = feed;
  const [read, setRead] = useState(0);
  const [away, setAway] = useState(false);
  const pull = <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} colors={[colors["accent-text"]]} progressBackgroundColor={colors.card} />;
  const side = wide ? "px-4" : "";

  if (problem || !pinned) {
    const again = <Button label={t("Try again")} busy={refreshing} onPress={() => void refresh()} />;
    return (
      <>
        {tabs && <View className="px-4" style={{ paddingTop: top + 14 }}>{tabs}</View>}
        {!problem ? <Loading />
          : problem === "offline"
            ? <Centered icon="no-answer" title={t("{name} can’t be reached", { name })} text={t("Your phone may be offline, or the server may be down.")}>{again}</Centered>
            : <Centered kind="problem" icon="problem" title={t("{name} didn’t open", { name })} text={t("The server had a problem. Try again in a moment.")}>{again}</Centered>}
      </>
    );
  }
  const nothing = !pinned.length && !items.length && next === undefined;
  return (
    <>
      {nothing && typeof empty === "function" ? empty(pull) : (
        <FlatList
          {...list}
          data={items}
          renderItem={each => item(each.item, endsOf(each.index, items.length, next !== undefined))}
          ListHeaderComponent={<>{tabs && <View className={`mb-4 ${side}`}>{tabs}</View>}{shelf}{nothing && typeof empty === "object" && (
            <View className="mt-24 items-center px-7">
              <Text accessibilityRole="header" className="text-center text-[17px]/[23px] font-semibold text-foreground">{empty.title}</Text>
              {empty.text && <Text className="mt-1.5 text-center text-[15px]/[21px] text-text-secondary">{empty.text}</Text>}
            </View>
          )}</>}
          // It keeps its place after the last page. Without it the list is shorter until the new rows are drawn, and what is on the screen moves.
          ListFooterComponent={next === undefined && !long ? undefined : (
            <View className="min-h-18 items-center justify-center pt-5.5">
              {next === undefined ? null : stuck ? (
                <Pressable accessibilityRole="button" onPress={() => void moreAgain()} className="min-h-12 flex-row flex-wrap items-center justify-center gap-x-1.5 active:opacity-60">
                  <Text className="text-base text-text-secondary">{t("The rest didn’t load.")}</Text>
                  <Text className="text-base font-medium text-foreground">{t("Try again")}</Text>
                </Pressable>
              ) : <ActivityIndicator accessibilityLabel={t("Loading…")} colorClassName="accent-text-secondary" />}
            </View>
          )}
          className="flex-1"
          contentContainerStyle={{ paddingTop: space.top + 14, paddingHorizontal: wide ? 0 : 16, paddingBottom: space.bottom + 24 }}
          // An iPhone puts the spinner below its header only if the system itself keeps that space free.
          contentInsetAdjustmentBehavior="automatic"
          refreshControl={pull}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          onEndReached={() => void more()}
          onEndReachedThreshold={2}
          onScroll={({ nativeEvent }) => {
            const left = nativeEvent.contentOffset.y > 80;
            scrolled(left);
            setAway(left);
          }}
          // What is on the screen stays there while the shelf above it comes, grows or goes. At the top a new list has to be seen.
          maintainVisibleContentPosition={away ? stay : undefined}
          scrollEventThrottle={100}
          initialNumToRender={wide ? 12 : 4}
          maxToRenderPerBatch={wide ? 12 : 4}
          windowSize={7}
        />
      )}
      {!quiet && missed > read && <Message key={missed} text={t("No answer from {name}", { name })} onDone={() => setRead(missed)} />}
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
