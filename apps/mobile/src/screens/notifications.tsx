import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { ActivityIndicator, AppState, Pressable, Text, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { ago } from "@/ago";
import { isUsable, nameAmong, useData, type Library, type NoticeTarget } from "@/data";
import { t } from "@/i18n";
import { Centered } from "@/parts/centered";
import { Header } from "@/parts/header";
import { Icon } from "@/parts/icon";
import type { IconName } from "@/parts/icons";
import { Message } from "@/parts/message";
import { Swipe } from "@/parts/swipe";
import { Initial } from "@/screens/comment-parts";
import { useInbox, type Row } from "@/screens/inbox";
import { List } from "@/screens/list";
import { markNotice } from "@/screens/marked";

/** The browser's page that leads there. */
export const noticePage = (id: string) => `/notifications/${encodeURIComponent(id)}`;

const nothing = { title: t("Nothing new"), text: t("Mentions and replies appear here.") };

/** What the servers tell the person about, from all accounts in the app. */
export function Notifications({ onLibrary, onOpen }: { onLibrary: (id: string) => void; onOpen: (library: Library, notice: string, target: NoticeTarget) => void }) {
  const { accounts: { libraries }, allowsHttp, readNotices, readNoticeTarget, readNotice, openInBrowser } = useData();
  /** The row that the person tapped last, while its server is asked where it leads. */
  const [opening, setOpening] = useState<string>(), asked = useRef<AbortController>(undefined), [said, setSaid] = useState<{ text: string; key: number }>();
  // What the person tapped opens only while they wait for it here.
  useFocusEffect(useCallback(() => {
    const stop = () => { asked.current?.abort(); setOpening(undefined); };
    const { remove } = AppState.addEventListener("change", state => { if (state === "background") stop(); });
    return () => { remove(); stop(); };
  }, []));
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
  const open = async ({ key, library, notice: { id, shared } }: Row) => {
    asked.current?.abort();
    setOpening(undefined);
    const { signal } = asked.current = new AbortController();
    setOpening(key);
    const answer = await readNoticeTarget(library, id, signal);
    if (signal.aborted) return;
    setOpening(undefined);
    if (answer.ok) return onOpen(library, id, { ...answer.target, ...answer.target.link && { link: { ...answer.target.link, name: shared?.name } } });
    // A newer server can lead somewhere that this app does not know. The browser's page marks it as read itself.
    if (shared && answer.reason === "problem") return openInBrowser(library.baseUrl, noticePage(id));
    if (answer.reason === "missing") markNotice(library.id, id, "gone");
    say(answer.reason === "missing" ? t("You can’t open this discussion any more") : answer.reason === "unreachable" ? t("No answer from {name}", { name: nameOf(library) }) : t("The server had a problem. Try again in a moment."));
  };
  const read = async ({ library, notice: { id } }: Row) => {
    if (!await readNotice(library, { id })) say(t("{name} didn’t mark it as read", { name: nameOf(library) }));
  };
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <Header title={t("Notifications")} more={unread.length ? [{ title: t("Mark all as read"), icon: "read", onPress: () => readAll(unread) }] : []} />
      <List wide library={{ name: usable.length === 1 ? nameOf(usable[0]!) : t("Your servers") }} feed={inbox} keyExtractor={({ key }) => key}
        tabs={lines.length > 0 && <View className="gap-2">{lines.map(({ library, ...line }) => <Line key={library.id} {...line} />)}</View>}
        item={row => <Item row={row} server={several ? nameOf(row.library) : undefined} busy={row.key === opening} onPress={() => void open(row)} onRead={() => void read(row)} />}
        empty={lines.length ? nothing : pull => <Centered icon="notifications" {...nothing} refreshControl={pull} />} />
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

function Item({ row: { notice, begins }, server, busy, onPress, onRead }: { row: Row; server?: string; busy: boolean; onPress: () => void; onRead: () => void }) {
  const { read, mentioned, agent, excerpt, title, shared, createdAt } = notice, author = notice.author ?? t("Participant"), { short, words } = ago(createdAt);
  const did = mentioned ? t("mentioned you") : t("replied"), text = excerpt || t("Image attachment"), link = shared && (shared.name ?? t("Share discussion"));
  const from = [title, link, server].filter(Boolean).join(" · "), color = read ? "text-text-secondary" : "text-foreground";
  return (
    <>
      {begins && <Text accessibilityRole="header" className="px-6.5 pt-2 pb-1.5 text-[13px]/[18px] font-medium text-text-secondary">{begins === "today" ? t("Today") : t("Earlier")}</Text>}
      <Swipe icon="read" onSwipe={read ? undefined : onRead}>
        <Pressable accessibilityRole="button" accessibilityState={{ busy }} onPress={onPress} accessibilityActions={read ? [] : [{ name: "read", label: t("Mark as read") }]} onAccessibilityAction={onRead} accessibilityLabel={[!read && t("Unread"), `${author}${agent ? `, ${t("Agent")},` : ""} ${did}`, words, text, from].filter(Boolean).join(", ")} className="flex-row gap-3 py-3 pr-4 pl-6.5 active:bg-bg-active">
          {!read && <View className="absolute top-6 left-2 size-2.5 rounded-full bg-brand" />}
          <Initial name={author} />
          <View className="flex-1 gap-0.5">
            <View className="flex-row gap-2">
              <Text className={`flex-1 text-base/[22px] ${color}`}><Text className={read ? "font-medium" : "font-semibold"}>{author}</Text>{agent && <Text className="text-[13px] text-text-secondary"> {t("Agent")}</Text>} {did}</Text>
              {busy ? <ActivityIndicator colorClassName="accent-text-secondary" /> : <Text className="text-[13px]/[22px] text-text-secondary">{short}</Text>}
            </View>
            <Text numberOfLines={3} className={`text-base/[22px] ${color}`}>{text}</Text>
            <Text className="text-[13px]/[18px] text-text-secondary">{from}</Text>
          </View>
        </Pressable>
      </Swipe>
    </>
  );
}
