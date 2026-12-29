import { useEffect, useEffectEvent, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { ago } from "@/ago";
import { useData, type Audience, type Data, type Library, type Version } from "@/data";
import { t } from "@/i18n";
import { Button } from "@/parts/button";
import { Icon } from "@/parts/icon";
import { Loading } from "@/parts/loading";
import { SideSheet } from "@/parts/side-sheet";

type Answer = Awaited<ReturnType<Data["readVersions"]>>;

/** What the server says about an artifact beside its page: its versions, and who can open it. It is asked once the page is
    there, and again for each new address of the page, so that a page that stays open for long does not go on with old news. After `look` there
    may be a newer version than those that are known: `doubt` lasts until the server has said which ones there are. */
export function useVersions(library: Library, slug: string, address: object | undefined) {
  const data = useData(), [answer, setAnswer] = useState<Answer>(), [audience, setAudience] = useState<Audience>(), [turn, setTurn] = useState(0), [doubt, setDoubt] = useState(false);
  const ask = useEffectEvent((signal: AbortSignal) => {
    const versions = data.readVersions(library, slug, signal);
    void versions.then(next => {
      if (signal.aborted) return;
      // What is known is better than an error that nobody has asked for, but not than a no.
      setAnswer(before => next.ok || doubt || !before?.ok || next.reason === "missing" ? next : before);
      if (next.ok) setDoubt(false);
    });
    void data.readDetails(library, slug, signal).then(async next => {
      // Opened by a notification, its card is not known yet. Who has it only through a link is refused the versions, and gets none.
      const isNew = next?.card && !data.recents(library).opened.some(each => each.slug === slug) && (await versions).ok;
      if (signal.aborted) return;
      if (isNew) data.rememberOpened(library, next!.card!);
      setAudience(next?.audience);
    });
  });
  useEffect(() => {
    if (!address) return;
    const stop = new AbortController();
    ask(stop.signal);
    return () => stop.abort();
  }, [address, turn]);
  return { answer, audience, doubt, again() { setAnswer(undefined); setTurn(turn + 1); }, recheck() { setTurn(turn => turn + 1); }, look() { setDoubt(true); setTurn(turn => turn + 1); } };
}

/** What the round button says of the version on the screen: nothing if it is the newest. */
export function tagOf(version?: Version) {
  if (!version || version.current) return;
  const { official, number: n } = version;
  if (n === undefined) return official ? t("Official") : t("Older");
  return official ? t("Official · v{n}", { n }) : t("Older · v{n}", { n });
}

/** What it says of a copy. */
export const offlineTag = (number?: number) => number === undefined ? t("Offline") : t("Offline · v{n}", { n: number });

/** The server does not tell a reader who is invited, so no text says that nobody is. */
export function whoOpens(audience: Audience | undefined, own: boolean) {
  switch (audience) {
    case "private": return own ? t("Only you and invited people can open this") : t("Only invited people can open this");
    case "tenant": return t("Members of this workspace can open this");
    case "login": return t("Signed-in users can open this");
    case "passcode": return t("Opens with a passcode");
    case "anyone": return t("Anyone with the link can open this");
    case "public": return t("Anyone can open this");
  }
}

interface Props {
  library: Library;
  answer?: Answer;
  /** The version on the screen. */
  shown?: string;
  open: boolean;
  /** Beside the page, and not over it. */
  side: boolean;
  onClose: () => void;
  onAgain: () => void;
  onChoose: (version: Version) => void;
}

export function Versions({ library, answer, shown, open, side, onClose, onAgain, onChoose }: Props) {
  return (
    <SideSheet side={side} open={open} onClose={onClose} title={t("Versions")}>
      {!answer ? <View className="h-40"><Loading label={t("Loading…")} /></View>
        : answer.ok ? <View className="pb-2">{answer.versions.map((version, index) => <Row key={version.id} version={version} first={!index} shown={version.id === shown} onPress={() => onChoose(version)} />)}</View>
          : (
            <View className="gap-6 px-6 pt-2 pb-6">
              <Text className="text-center text-base text-text-secondary">{answer.reason === "unreachable" ? t("{name} can’t be reached", { name: library.name }) : t("The versions didn’t load")}</Text>
              <Button label={t("Try again")} onPress={onAgain} />
            </View>
          )}
    </SideSheet>
  );
}

function Row({ version: { number: n, official, own, author, createdAt }, first, shown, onPress }: { version: Version; first: boolean; shown: boolean; onPress: () => void }) {
  const title = n === undefined ? t("Version") : t("Version {n}", { n }), who = own ? t("You") : author, { short, words } = ago(createdAt);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={[title, official && t("Official"), who, words].filter(Boolean).join(", ")} aria-selected={shown}
      onPress={onPress} className="min-h-14 flex-row items-center gap-3 px-6 py-2.5 active:bg-bg-active">
      {!first && Platform.OS === "ios" && <View className="absolute top-0 right-0 left-6 h-px bg-border" />}
      <View className="flex-1">
        <View className="flex-row flex-wrap items-center gap-x-2">
          <Text className="text-base text-foreground">{title}</Text>
          {official && <View className="flex-row items-center gap-1"><Icon name="official" size={16} color="success" /><Text className="text-[14px]/[20px] text-success">{t("Official")}</Text></View>}
          {shown && <Text className="ml-auto text-base text-text-secondary">{t("Viewing")}</Text>}
        </View>
        <View className="flex-row">
          {who && <Text numberOfLines={1} className="shrink text-[14px]/[20px] text-text-secondary">{who}</Text>}
          <Text className="text-[14px]/[20px] text-text-secondary">{who ? ` · ${short}` : short}</Text>
        </View>
      </View>
    </Pressable>
  );
}
