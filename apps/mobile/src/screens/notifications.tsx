import { useState } from "react";
import { Pressable, Text, useWindowDimensions, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { ago } from "@/ago";
import { isUsable, nameAmong, useData, type Library } from "@/data";
import { t } from "@/i18n";
import { Centered } from "@/parts/centered";
import { Header } from "@/parts/header";
import { HeldMenu } from "@/parts/held-menu";
import { Icon } from "@/parts/icon";
import type { IconName } from "@/parts/icons";
import { Message } from "@/parts/message";
import { Swipe } from "@/parts/swipe";
import { Initial } from "@/screens/comment-parts";
import { useInbox, type Row } from "@/screens/inbox";
import { List } from "@/screens/list";
import { noticePage, wordsOf } from "@/screens/mail";

const nothing = { title: t("Nothing new"), text: t("Mentions and replies appear here.") };

/** What the servers tell the person about, from all accounts in the app. */
export function Notifications({ onLibrary, onOpen }: { onLibrary: (id: string) => void; onOpen: (row: Row) => void }) {
  const { accounts: { libraries }, allowsHttp, readNotices, readNotice } = useData();
  const [said, setSaid] = useState<{ text: string; key: number }>();
  const refused = libraries.filter(({ insecure }) => insecure && !allowsHttp), expired = libraries.filter(library => library.expired && !refused.includes(library));
  const usable = libraries.filter(library => isUsable(library, allowsHttp)), inbox = useInbox(readNotices, usable);
  const nameOf = (library: Library) => nameAmong(library, libraries), several = libraries.length > 1;
  /** The accounts that did not hear that all is read. */
  const [unheard, setUnheard] = useState<string[]>([]), unread = inbox.items.filter(({ notice }) => !notice.read);
  const say = (text: string) => setSaid(before => ({ text, key: (before?.key ?? 0) + 1 }));
  /** Each account up to the newest of these, and not up to now: something can have come that the person has not seen. */
  const readAll = (rows: Row[]) => new Map(rows.map(row => [row.library.id, row] as const).reverse()).forEach(async ({ library, notice: { createdAt: through } }, id) => {
    const heard = await readNotice(library, { through });
    setUnheard(before => [...before.filter(each => each !== id), ...heard ? [] : [id]]);
  });
  const left = usable.filter(({ id }) => unheard.includes(id) && unread.some(({ library }) => library.id === id));
  const lines = [
    ...refused.map(library => ({ library, icon: "unlocked", text: t("{name}’s address isn’t encrypted", { name: nameOf(library) }), action: t("Open"), onPress: () => onLibrary(library.id) } as const)),
    ...expired.map(library => ({ library, icon: "key", text: t("Your session with {name} has expired.", { name: nameOf(library) }), action: t("Sign in"), onPress: () => onLibrary(library.id) } as const)),
    ...left.map(library => ({ library, icon: "problem", text: t("{name} didn’t mark them as read", { name: nameOf(library) }), action: t("Try again"), onPress: () => readAll(unread.filter(row => row.library.id === library.id)) } as const)),
    // The page says it itself if there is nothing else.
    ...inbox.problem ? [] : inbox.silent.filter(({ library }) => !left.some(({ id }) => id === library.id)).map(({ library, reason, again }) => ({
      library, icon: reason === "offline" ? "no-answer" : "problem", text: t(reason === "offline" ? "{name} can’t be reached" : "{name} had a problem", { name: nameOf(library) }), action: t("Try again"), onPress: again,
    } as const)),
  ];
  const read = async ({ library, notice: { id } }: Row) => {
    if (!await readNotice(library, { id })) say(t("{name} didn’t mark it as read", { name: nameOf(library) }));
  };
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <Header title={t("Inbox")} more={unread.length ? [{ title: t("Mark all as read"), icon: "read", onPress: () => readAll(unread) }] : []} />
      <List wide library={{ name: usable.length === 1 ? nameOf(usable[0]!) : t("Your servers") }} feed={inbox} keyExtractor={({ key }) => key}
        tabs={lines.length > 0 && <View className="gap-2">{lines.map(({ library, ...line }) => <Line key={library.id} {...line} />)}</View>}
        item={row => <Item row={row} server={several ? nameOf(row.library) : undefined} onPress={() => onOpen(row)} onRead={() => void read(row)} />}
        empty={lines.length ? nothing : pull => <Centered icon="inbox" {...nothing} refreshControl={pull} />} />
      {said && <Message key={said.key} text={said.text} onDone={() => setSaid(undefined)} />}
    </GestureHandlerRootView>
  );
}

/** Why the notices of one account are not in the list. The whole line does what helps. */
function Line({ icon, text, action, onPress }: { icon: IconName; text: string; action: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} className="min-h-12 flex-row items-center gap-3 bg-bg-active px-4 py-2.5 active:opacity-60 ios:rounded-[18px] android:rounded-2xl">
      <Icon name={icon} size={20} color="text-secondary" />
      <Text className="shrink grow text-[15px]/[21px] text-foreground">{text} <Text className="font-medium text-accent-text">{action}</Text></Text>
    </Pressable>
  );
}

/** A line of a mail inbox: who, what they say, about which artifact, and when. */
function Item({ row: { library, notice, begins }, server, onPress, onRead }: { row: Row; server?: string; onPress: () => void; onRead: () => void }) {
  const { id, read, mentioned, agent, title, shared, createdAt } = notice, author = notice.author ?? t("Participant"), { short, words } = ago(createdAt);
  const did = mentioned ? t("mentioned you") : t("replied"), text = wordsOf(notice, library), link = shared && (shared.name ?? t("Share discussion"));
  const from = [title, link, server].filter(Boolean).join(" · "), color = read ? "text-text-secondary" : "text-foreground";
  // One line of a large text says too little.
  const isLarge = useWindowDimensions().fontScale > 1.3, lines = isLarge ? 2 : 1;
  const row = (
    <Pressable accessibilityRole="button" onPress={read ? onPress : undefined} accessibilityActions={read ? [] : [{ name: "read", label: t("Mark as read") }]} onAccessibilityAction={onRead} accessibilityLabel={[!read && t("Unread"), `${author}${agent ? `, ${t("Agent")},` : ""} ${did}`, words, text, from].filter(Boolean).join(", ")} className="flex-row gap-3 bg-background py-3 pr-4 pl-6.5 active:bg-bg-active">
      {!read && <View className="absolute top-7 left-2 size-2.5 rounded-full bg-accent-text" />}
      <Initial name={author} large />
      <View className="flex-1">
        <View className={`flex-row items-baseline gap-x-2 ${isLarge ? "flex-wrap" : ""}`}>
          <Text numberOfLines={lines} className={`shrink text-base/[22px] ${read ? "" : "font-semibold"} ${color}`}>{author}</Text>
          {agent && <Text className="text-[13px]/[22px] text-text-secondary">{t("Agent")}</Text>}
          <Text className={`text-[13px]/[22px] text-text-secondary ${isLarge ? "" : "ml-auto"}`}>{short}</Text>
        </View>
        <Text numberOfLines={lines} className={`text-base/[22px] ${read ? "" : "font-medium"} ${color}`}>{text}</Text>
        <Text numberOfLines={lines} className="text-[14px]/[20px] text-text-secondary">{from}</Text>
      </View>
    </Pressable>
  );
  return (
    <>
      {begins && <Text accessibilityRole="header" className="px-6.5 pt-2 pb-1.5 text-[13px]/[18px] font-medium text-text-secondary">{begins === "today" ? t("Today") : t("Earlier")}</Text>}
      <Swipe icon="read" onSwipe={read ? undefined : onRead}>
        {read ? row : <HeldMenu address={library.baseUrl + noticePage(id)} onPress={onPress} items={[{ id: "read", title: t("Mark as read"), icon: "read" }]} onItem={onRead}>{row}</HeldMenu>}
      </Swipe>
    </>
  );
}
