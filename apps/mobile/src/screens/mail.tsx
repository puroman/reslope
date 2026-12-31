import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { AppState, Pressable, ScrollView, Text, View } from "react-native";
import { ago } from "@/ago";
import { nameAmong, useData, type Library, type Notice, type NoticeTarget } from "@/data";
import { t } from "@/i18n";
import { Button } from "@/parts/button";
import { Cover } from "@/parts/cover";
import { coverQueue } from "@/parts/cover-queue";
import { Header, useScrollSpace } from "@/parts/header";
import { Message } from "@/parts/message";
import { Initial } from "@/screens/comment-parts";
import { markNotice } from "@/screens/marked";

/** The browser's page that leads there. */
export const noticePage = (id: string) => `/notifications/${encodeURIComponent(id)}`;

/** What it says. The name of whoever reads it says nothing at the start of a mention. */
export function wordsOf({ excerpt }: Pick<Notice, "excerpt">, { person }: Pick<Library, "person">) {
  const you = `@${person} `;
  return (excerpt.startsWith(you) ? excerpt.slice(you.length) : excerpt) || t("Image attachment");
}

/** One message of the inbox, with its artifact at the end like an attachment. To open it is to read it. */
export function Mail({ library, notice, onOpen }: { library: Library; notice: Notice; onOpen: (target: NoticeTarget) => void }) {
  const { accounts: { libraries }, readNotice, readNoticeTarget, openInBrowser } = useData(), space = useScrollSpace(), [queue] = useState(coverQueue);
  const { id, agent, mentioned, shared, version, artifact, title } = notice, author = notice.author ?? t("Participant"), { words } = ago(notice.createdAt), name = nameAmong(library, libraries);
  /** The server is asked where the discussion is. */
  const [opening, setOpening] = useState(false), asked = useRef<AbortController>(undefined), [gone, setGone] = useState(false), [said, setSaid] = useState<{ text: string; key: number }>();
  // It opens only while the person waits for it here.
  useFocusEffect(useCallback(() => {
    const stop = () => { asked.current?.abort(); setOpening(false); };
    const { remove } = AppState.addEventListener("change", state => { if (state === "background") stop(); });
    return () => { remove(); stop(); };
  }, []));
  // Without an answer it stays unread in the list, and its artifact tries again.
  const seen = useEffectEvent(() => { if (!notice.read) void readNotice(library, { id }); });
  useEffect(() => seen(), []);
  const open = async () => {
    asked.current?.abort();
    const { signal } = asked.current = new AbortController();
    setOpening(true);
    const answer = await readNoticeTarget(library, id, signal);
    if (signal.aborted) return;
    setOpening(false);
    if (answer.ok) return onOpen({ ...answer.target, ...answer.target.link && { link: { ...answer.target.link, name: shared?.name } } });
    // A newer server can lead somewhere that this app does not know.
    if (shared && answer.reason === "problem") return openInBrowser(library.baseUrl, noticePage(id));
    if (answer.reason === "missing") {
      markNotice(library.id, id, "gone");
      return setGone(true);
    }
    setSaid(before => ({ text: answer.reason === "unreachable" ? t("No answer from {name}", { name }) : t("The server had a problem. Try again in a moment."), key: (before?.key ?? 0) + 1 }));
  };
  const about = [version !== undefined && t("Version {n}", { n: version }), shared && (shared.name ?? t("Share discussion")), libraries.length > 1 && name].filter(Boolean).join(" · ");
  return (
    <View className="flex-1 bg-background">
      <Header title={t("Message")} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{ paddingTop: space.top + 14, paddingBottom: space.bottom + 24 }} contentContainerClassName="gap-6 px-4">
        <View className="flex-row items-center gap-3">
          <Initial name={author} large />
          <View className="flex-1">
            <Text className="text-[17px]/[23px] font-semibold text-foreground">{author}{agent && <Text className="text-[14px] font-normal text-text-secondary"> {t("Agent")}</Text>}</Text>
            <Text className="text-[14px]/[20px] text-text-secondary">{mentioned ? t("Mentioned you") : t("Replied in a discussion you follow")} · {words}</Text>
          </View>
        </View>
        <Text selectable className="text-[17px]/[26px] text-foreground">{wordsOf(notice, library)}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={[title, about].filter(Boolean).join(", ")} accessibilityHint={t("Open in artifact")} disabled={gone || opening} onPress={() => void open()}
          className="flex-row items-center gap-3 rounded-2xl bg-bg-active p-3 active:opacity-60">
          {artifact?.cover && <View className="w-20"><Cover library={library} artifact={artifact} queue={queue} round={0} small="row" /></View>}
          <View className="flex-1">
            <Text numberOfLines={3} className="text-base/[21px] font-medium text-foreground">{title}</Text>
            {about !== "" && <Text className="mt-0.5 text-[14px]/[20px] text-text-secondary">{about}</Text>}
          </View>
        </Pressable>
        {gone ? <Text accessibilityLiveRegion="polite" className="text-center text-[15px]/[21px] text-text-secondary">{t("You can’t open this discussion any more")}</Text>
          : <Button label={t("Open in artifact")} busy={opening} onPress={() => void open()} />}
      </ScrollView>
      {said && <Message key={said.key} text={said.text} onDone={() => setSaid(undefined)} />}
    </View>
  );
}
