import { participantTone } from "@reslope/contracts/directory";
import { countText } from "@reslope/contracts/i18n";
import type { CommentThread, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { statusOf, type DiscussionFeed } from "@reslope/ui/comments/core/feed";
import { pinOf } from "@reslope/ui/comments/core/overview";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { ago } from "@/ago";
import type { Library } from "@/data";
import { t } from "@/i18n";
import { Again } from "@/parts/again";
import { Button } from "@/parts/button";
import { Icon } from "@/parts/icon";
import type { IconName } from "@/parts/icons";
import { Loading } from "@/parts/loading";
import { Sheet } from "@/parts/sheet";
import { CommentText, plainText } from "@/screens/comment-text";
import type { createComments } from "@/screens/comments";

interface Props {
  library: Library;
  comments: ReturnType<typeof createComments>;
  open: boolean;
  onClose: () => void;
  /** How high it is when it opens. */
  height?: "half" | "full";
  testID?: string;
}

const never = () => () => {};
const useFeedState = (feed?: DiscussionFeed) => useSyncExternalStore(feed?.subscribe ?? never, () => feed?.getState());

/** The comments of an artifact in a sheet over it: the open ones, and below them the resolved ones if the person wants to see them. */
export function Comments({ library: { name }, comments, open, onClose, height = "half", testID }: Props) {
  const { canRead, problem, open: feed, resolved, withResolved = false } = useSyncExternalStore(comments.subscribe, comments.now);
  const list = useFeedState(feed), old = useFeedState(resolved), unread = useSyncExternalStore(comments.unread.subscribe, comments.unread.getState).messages;
  useEffect(() => {
    comments.look(open);
    return () => comments.look(false);
  }, [comments, open]);
  const denied = canRead === false || [list, withResolved ? old : undefined].some(each => each?.denied || each?.access?.canRead === false);
  // An older server does not count them.
  const counts = list?.counts, shown = canRead && !denied && list?.drawn, some = shown && (withResolved || counts?.resolved !== 0), count = shown ? counts?.open ?? list.total : 0;
  return (
    <Sheet open={open} onClose={onClose} title={t("Comments")} count={count || undefined} resizable={height} testID={testID} button={some ? {
      icon: "filter", label: t("Filter"),
      menu: [{ items: [{ title: counts ? t("Show resolved ({n})", { n: counts.resolved }) : t("Show resolved"), on: withResolved, onPress: () => comments.showResolved(!withResolved) }] }],
    } : undefined}>
      {denied ? <Notice icon="comments" title={t("You can’t read these comments")} text={t("They may be turned off, or open to members only.")} />
        : !feed || !list || !shown ? <Missing name={name} problem={canRead ? list?.problem?.cause : problem} again={canRead && feed ? feed.refresh : comments.again} />
          : (
            <View className="pb-6">
              {list.arrived > 0 && list.rows.length > 0 && (
                <Pressable accessibilityRole="button" onPress={() => void feed.refresh()} className="min-h-12 items-center justify-center px-5 active:opacity-60">
                  <Text className="text-base font-medium text-accent-text">{countText(t, list.arrived, "{n} new comment", "{n} new comments")}</Text>
                </Pressable>
              )}
              <Rows feed={feed} unread={new Set(unread.map(({ threadId }) => threadId))} />
              {!list.rows.length && !withResolved && <Notice icon="comments" title={counts?.resolved ? t("No open comments") : t("No comments yet")} />}
              {withResolved && resolved && counts?.resolved !== 0 && (
                <>
                  <Text accessibilityRole="header" className="px-5 pt-5 pb-2 text-[13px]/[18px] font-medium text-text-secondary">{t("Resolved")}</Text>
                  {old?.drawn ? <Rows feed={resolved} /> : <Missing name={name} problem={old?.problem?.cause} again={resolved.refresh} />}
                </>
              )}
            </View>
          )}
    </Sheet>
  );
}

/** One thing to say in place of the list. */
function Notice({ icon, problem, title, text, children }: { icon: IconName; problem?: boolean; title: string; text?: string; children?: ReactNode }) {
  return (
    <View className="items-center px-7 pt-10 pb-6">
      <View className={`size-13 items-center justify-center rounded-[14px] ${problem ? "bg-danger-subtle" : "bg-bg-active"}`}><Icon name={icon} color={problem ? "destructive" : "foreground"} /></View>
      <Text accessibilityRole="header" className="mt-4 text-center text-[20px]/[27px] font-semibold text-foreground">{title}</Text>
      {text && <Text className="mt-2.5 text-center text-base text-text-secondary">{text}</Text>}
      {children && <View className="mt-6 self-stretch">{children}</View>}
    </View>
  );
}

/** A list that has not come yet, or did not come. */
function Missing({ name, problem, again }: { name: string; problem?: unknown; again: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  if (!problem) return <View className="h-40"><Loading label={t("Loading…")} /></View>;
  const button = <Button label={t("Try again")} busy={busy} onPress={() => { setBusy(true); void again().finally(() => setBusy(false)); }} />;
  return statusOf(problem)
    ? <Notice problem icon="problem" title={t("The comments didn’t load")} text={t("The server had a problem. Try again in a moment.")}>{button}</Notice>
    : <Notice icon="no-answer" title={t("{name} can’t be reached", { name })} text={t("Your phone may be offline, or the server may be down.")}>{button}</Notice>;
}

/** The rows that are there, and the way to those that are not. */
function Rows({ feed, unread }: { feed: DiscussionFeed; unread?: ReadonlySet<string> }) {
  const { rows, access, hasMore, loading, problem } = useFeedState(feed)!;
  return (
    <>
      {rows.map(row => <Row key={row.thread.id} row={row} reader={access?.userId} unread={unread?.has(row.thread.id)} />)}
      {problem ? <View className="px-5"><Again text={t("Some comments didn’t load.")} onPress={() => void feed.refresh()} /></View>
        : hasMore && (
          <View className="min-h-12 justify-center px-5">
            {loading ? <ActivityIndicator accessibilityLabel={t("Loading…")} colorClassName="accent-text-secondary" />
              : <Pressable accessibilityRole="button" onPress={() => void feed.loadMore()} className="min-h-12 justify-center active:opacity-60"><Text className="text-center text-base font-medium text-foreground">{t("Load more comments")}</Text></Pressable>}
          </View>
        )}
    </>
  );
}

const tones = ["bg-avatar-0", "bg-avatar-1", "bg-avatar-2", "bg-avatar-3", "bg-avatar-4", "bg-avatar-5", "bg-avatar-6", "bg-avatar-7"];
/** A quote can be long, and only one line of it is shown. */
const oneLine = (text: string) => text.slice(0, 300).replace(/\s+/g, " ").trim();

/** The place in the artifact that a comment is about. Nothing if it is about all of it. */
function spotOf({ anchor, context }: CommentThread) {
  if (anchor.kind === "document") return;
  const quote = anchor.kind === "image" ? undefined : anchor.quote, excerpt: unknown = context?.excerpt;
  return oneLine(typeof excerpt === "string" ? excerpt : "") || oneLine(quote?.exact ?? "")
    || (anchor.kind === "pdf" ? t("Page {page}", { page: anchor.page }) : t("Part of the page"));
}

/** The first comment of a thread, with where it is and what came of it. */
function Row({ row, reader, unread = false }: { row: CommentThreadDetail; reader?: string | null; unread?: boolean }) {
  const [first] = row.messages.items, spot = spotOf(row.thread), { short, words } = ago(row.thread.createdAt), { replies, more } = pinOf(row);
  const who = first?.authorDisplayName || t("Participant"), you = first && first.authorUserId === reader && t("(you)"), pictures = first?.attachments?.length ?? 0;
  const notes = [
    pictures > 0 && countText(t, pictures, "Picture", "{n} pictures"),
    more ? t("{n} replies", { n: `${replies}+` }) : replies > 0 && countText(t, replies, "1 reply", "{n} replies"),
  ].filter(Boolean).join(" · ");
  const text = first ? plainText(first.content) : "";
  return (
    <View accessible accessibilityLabel={[you ? `${who} ${you}` : who, words, unread && t("Unread"), spot, text, notes].filter(Boolean).join(", ")} className="flex-row gap-3 px-5 py-3">
      <View className={`size-8 items-center justify-center rounded-full ${tones[participantTone(first?.authorUserId ?? who)]}`}>
        <Text allowFontScaling={false} className="text-[13px]/[18px] font-medium text-on-avatar">{[...who][0]!.toUpperCase()}</Text>
      </View>
      <View className="flex-1 gap-1">
        <View className="flex-row items-center gap-2">
          <Text numberOfLines={1} className="shrink text-[15px]/[20px] font-medium text-foreground">{who}</Text>
          {you && <Text className="text-[15px]/[20px] text-foreground">{you}</Text>}
          <Text className="text-[13px]/[18px] text-text-secondary">{short}</Text>
          {unread && <View className="ml-auto size-2.5 rounded-full bg-brand" />}
        </View>
        {spot && <View className="border-l-2 border-brand pl-2"><Text numberOfLines={1} className="text-[14px]/[20px] text-text-secondary">{spot}</Text></View>}
        {text !== "" && <Text numberOfLines={4} className={`text-[15px]/[21px] ${first!.content.state === "visible" ? "text-foreground" : "text-text-secondary"}`}>{first!.content.state === "visible" ? <CommentText content={first!.content} /> : text}</Text>}
        {notes !== "" && <Text className="text-[13px]/[18px] text-text-secondary">{notes}</Text>}
      </View>
    </View>
  );
}
