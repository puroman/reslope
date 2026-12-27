import { useEffect, useRef, useState } from "react";
import { AppState, Platform, Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import type { Copy } from "@/copies";
import { isUsable, nameAmong, useData, type Library } from "@/data";
import { t } from "@/i18n";
import { Centered } from "@/parts/centered";
import { CopyRow } from "@/parts/copy-row";
import { coverQueue } from "@/parts/cover-queue";
import { Header, useScrollSpace } from "@/parts/header";
import { HeldMenu } from "@/parts/held-menu";
import { Message, type MessageProps } from "@/parts/message";
import { endsOf, RowGap, type Ends } from "@/parts/rows";
import { SwipeAway } from "@/parts/swipe";
import { useCopies } from "@/screens/keeping";
import { bytesText } from "@/size";

type Say = (text: string, action?: MessageProps["action"]) => void;

/** Everything that the phone keeps of artifacts, by server, with what it takes. */
export function Offline({ onOpen }: { onOpen: (library: Library, copy: Copy) => void }) {
  const { accounts: { libraries }, allowsHttp, copies, offlineLimit } = useData(), space = useScrollSpace();
  const kept = useCopies(libraries.filter(library => isUsable(library, allowsHttp)));
  const [said, setSaid] = useState<{ text: string; key: number; action?: MessageProps["action"] }>();
  const say: Say = (text, action) => setSaid(before => ({ text, action, key: (before?.key ?? 0) + 1 }));
  /** The person has removed this one. The phone deletes it when they can not take that back any more: without a network nothing else would bring it back. */
  const going = useRef<Copy>(undefined), [gone, setGone] = useState<Copy>();
  const setGoing = (copy?: Copy) => { going.current = copy; setGone(copy); };
  const finish = () => {
    const copy = going.current;
    setGoing();
    if (copy) try { copies.remove(copy); } catch { say(t("Couldn’t remove the copy")); }
  };
  const remove = (copy: Copy) => {
    finish();
    setGoing(copy);
    say(t("Copy removed"), { label: t("Undo"), onPress: () => { setGoing(); setSaid(undefined); } });
  };
  useEffect(() => {
    const { remove } = AppState.addEventListener("change", state => { if (state === "background" && going.current) { setSaid(undefined); finish(); } });
    return () => { remove(); finish(); };
    // It only uses what never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const groups = kept?.map(({ library, copies }) => ({ library, copies: copies.filter(({ account, slug }) => account !== gone?.account || slug !== gone.slug) })).filter(({ copies }) => copies.length);
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <Header title={t("Offline")} />
      {groups && !groups.length ? <Centered icon="offline" title={t("No offline copies")} text={t("Open an artifact and choose Keep offline in its menu.")} /> : (
        <ScrollView className="flex-1 bg-grouped" contentInsetAdjustmentBehavior="automatic" contentContainerClassName="gap-5.5" contentContainerStyle={{ paddingTop: space.top + 8, paddingBottom: space.bottom + 24 }}>
          {groups?.map(({ library, copies }) => (
            <View key={library.id}>
              {libraries.length > 1 && <Text accessibilityRole="header" className="px-8 pb-2 text-[14px]/[20px] text-muted-foreground android:font-medium android:text-accent-text">{nameAmong(library, libraries)}</Text>}
              <Group library={library} copies={copies} onOpen={onOpen} onRemove={remove} say={say} />
            </View>
          ))}
          {groups && <Text className="px-8 text-[14px]/[20px] text-muted-foreground">{t("{used} of {limit} used", { used: bytesText(copies.used() - (gone?.size ?? 0)), limit: bytesText(offlineLimit) })}</Text>}
        </ScrollView>
      )}
      {said && <Message key={said.key} text={said.text} action={said.action} onDone={() => { setSaid(undefined); finish(); }} />}
    </GestureHandlerRootView>
  );
}

interface GroupProps {
  library: Library;
  copies: Copy[];
  onOpen: (library: Library, copy: Copy) => void;
  onRemove: (copy: Copy) => void;
  say: Say;
}

function Group({ copies, ...props }: GroupProps) {
  return (
    <View className="mx-4 overflow-hidden ios:rounded-[26px] ios:bg-card">
      {copies.map((copy, index) => (
        <View key={copy.slug}>
          {index > 0 && <View className="ios:ml-25"><RowGap /></View>}
          <Item copy={copy} ends={endsOf(index, copies.length)} {...props} />
        </View>
      ))}
    </View>
  );
}

const removing = t("Remove offline copy");

function Item({ library, copy, ends: { first, last }, onOpen, onRemove, say }: Omit<GroupProps, "copies"> & { copy: Copy; ends: Ends }) {
  const { copies, readVersions } = useData(), [queue] = useState(coverQueue), [updating, setUpdating] = useState(false), old = copies.outdated(copy);
  // Beside large text there is no room for it, and on Android there are the dots.
  const below = useWindowDimensions().fontScale > 1.3 || Platform.OS === "android";
  const update = async () => {
    setUpdating(true);
    const answer = await readVersions(library, copy.slug, new AbortController().signal), newest = answer.ok ? answer.versions.find(({ current }) => current) : undefined;
    const done = await copies.keep(library, { ...copy, number: newest?.number }, newest?.id);
    setUpdating(false);
    if (done.ok) say(newest?.number === undefined ? t("Updated") : t("Updated to v{n}", { n: newest.number }));
    else if (done.reason !== "stopped") say(done.reason === "room" ? t("There’s no room for this copy") : t("Couldn’t update this copy"));
  };
  const remove = () => onRemove(copy);
  const row = (
    <CopyRow library={library} copy={copy} queue={queue} note={old ? t("There’s a newer version") : undefined} onPress={() => onOpen(library, copy)}
      accessibilityActions={[{ name: "remove", label: removing }]} onAccessibilityAction={remove} className={`flex-row items-center gap-3 py-3 pl-4 active:bg-bg-active android:pr-12 ${below ? "ios:pr-4" : "flex-1 pr-3"}`} />
  );
  const block = (
    <View className={`overflow-hidden bg-card ${below ? "" : "flex-row items-center"} android:rounded-[4px] ${first ? "android:rounded-t-[20px]" : ""} ${last ? "android:rounded-b-[20px]" : ""}`}>
      {Platform.OS === "ios" ? row : <HeldMenu address={library.baseUrl} onPress={() => onOpen(library, copy)} items={[{ id: "remove", title: removing, icon: "offline-off" }]} onItem={remove} dots="row">{row}</HeldMenu>}
      {old && (
        <Pressable accessibilityRole="button" accessibilityLabel={`${updating ? t("Updating…") : t("Update")}, ${copy.title}`} aria-busy={updating} disabled={updating} onPress={() => void update()}
          className={`min-h-10 items-center justify-center rounded-full bg-bg-active px-4.5 py-2 active:opacity-60 ${below ? "mb-3 ml-25 self-start" : "mr-3.5"}`}>
          <Text className="text-[15px]/[20px] font-medium text-foreground">{updating ? t("Updating…") : t("Update")}</Text>
        </Pressable>
      )}
    </View>
  );
  return Platform.OS === "ios" ? <SwipeAway label={t("Remove")} onPress={remove}>{block}</SwipeAway> : block;
}
