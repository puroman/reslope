import type { CommentMessage, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import type { DiscussionFeed } from "@reslope/ui/comments/core/feed";
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type ComponentRef } from "react";
import { AccessibilityInfo, ActivityIndicator, AppState, Pressable, Text, View, type LayoutChangeEvent } from "react-native";
import { ago } from "@/ago";
import { useData } from "@/data";
import { t } from "@/i18n";
import { Again } from "@/parts/again";
import { Icon } from "@/parts/icon";
import { FullPicture, type FullPictureProps } from "@/parts/full-picture";
import { SheetScroll } from "@/parts/sheet";
import { Author, authorOf, Beside, Spot, spotOf } from "@/screens/comment-parts";
import { Attached, type LoadPicture, type OpenPicture } from "@/screens/comment-picture";
import { CommentText, plainText } from "@/screens/comment-text";
import type { Goal } from "@/screens/comment-list";
import { phoneClock } from "@/screens/comments";
import { useSights } from "@/screens/sights";

/** The pictures of what is on the screen and the last few before them. Each can have megabytes, and a thread any number of them. */
export function hold(before: string[], seen: CommentMessage[]) {
  const now = seen.flatMap(({ attachments = [] }) => attachments.map(({ id }) => id)), next = [...before.filter(id => !now.includes(id)).slice(-4), ...now];
  return next.join() === before.join() ? before : next;
}

/** One thread with all that was said in it. What was on the screen for a moment counts as read. */
export function Thread({ row: { thread, messages: { items, nextCursor } }, feed, onSee, load, footer, sent, goal, onGo, missed }: { row: CommentThreadDetail; feed: DiscussionFeed; onSee: (ids: string[]) => void; load: LoadPicture; /** Something is below it. */ footer: boolean; /** The last reply of this person. The thread goes to its end once it is there. */ sent?: string; /** The person came for this one. */ goal?: Goal; /** To the place in the artifact. */ onGo?: () => void; /** Why it did not go there. */ missed?: string }) {
  const [held, setHeld] = useState<string[]>([]);
  const see = (ids: string[]) => { onSee(ids); setHeld(before => hold(before, items.filter(({ id }) => ids.includes(id)))); };
  const [full, setFull] = useState<Omit<FullPictureProps, "onClose"> & { id: string }>();
  // It goes with its comment.
  const opened = full && items.some(({ content, attachments }) => content.state === "visible" && attachments?.some(({ id }) => id === full.id)) ? full : undefined;
  const { access, busy, problem } = useSyncExternalStore(feed.subscribe, feed.getState), { behind, onTouch, onBox, onScroll, onThing } = useSights(see, items.map(({ id }) => id), Boolean(opened));
  const { openLink } = useData(), spot = spotOf(thread), { resolution } = thread;
  const scroll = useRef<ComponentRef<typeof SheetScroll>>(null), [before] = useState(sent), came = sent !== before && items.some(({ id }) => id === sent);
  // Under a picture it stays where it is, also for later.
  const follow = useEffectEvent(() => { if (!opened) scroll.current?.scrollToEnd(); });
  useEffect(() => { if (came) follow(); }, [came, sent]);
  const found = goal && items.some(({ id }) => id === goal.message), arrived = useEffectEvent(() => goal?.onThere());
  useEffect(() => {
    if (!found) return;
    // Nobody sees it while the app is away.
    const tell = () => { if (phoneClock.visible()) { remove(); arrived(); } }, { remove } = AppState.addEventListener("change", tell);
    tell();
    return remove;
  }, [found]);
  // Once: its pictures can move it later, under the hand of the person.
  const went = useRef(false), goGoal = (y: number) => {
    // A frame later: Android runs the order to scroll before it places the replies that just came, and would stop at the old end.
    if (!went.current) requestAnimationFrame(() => scroll.current?.scrollTo({ y: Math.max(0, y - 60), animated: false }));
    went.current = true;
  };
  useEffect(() => { if (missed) AccessibilityInfo.announceForAccessibility(missed); }, [missed]);
  const more = () => { feed.clearProblem(); void feed.loadReplies(); };
  return (
    <View onLayout={onBox} onTouchStart={onTouch} className="flex-1">
      <SheetScroll ref={scroll} footer={footer} onScroll={onScroll} scrollEventThrottle={100}>
        {spot && (onGo ? <Pressable accessibilityRole="button" accessibilityLabel={t("Show this part: {part}", { part: spot })} onPress={onGo} className="min-h-12 justify-center px-5 active:opacity-60"><Spot>{spot}</Spot></Pressable>
          : <View className="px-5 pt-1 pb-2"><Spot>{spot}</Spot></View>)}
        {missed && <Text className="px-5 pb-2 text-[13px]/[18px] text-text-secondary">{missed}</Text>}
        {items.map(message => <Message key={message.id} message={message} reader={access?.userId} load={load} held={held} onOpen={({ id, width, height }, address, label) => setFull({ id, address, label, size: { width, height } })} onLink={address => void behind(openLink(address))} isGoal={message.id === goal?.message} onLayout={event => { onThing(message.id)(event); if (message.id === goal?.message) goGoal(event.nativeEvent.layout.y); }} />)}
        {nextCursor && (problem ? <View className="px-5"><Again text={t("Some replies didn’t load.")} onPress={more} /></View> : (
          <View className="min-h-12 justify-center px-5">
            {busy ? <ActivityIndicator accessibilityLabel={t("Loading…")} colorClassName="accent-text-secondary" />
              : <Pressable accessibilityRole="button" onPress={more} className="min-h-12 justify-center active:opacity-60"><Text className="text-center text-base font-medium text-foreground">{t("Load more replies")}</Text></Pressable>}
          </View>
        ))}
        {resolution.status === "resolved" && (
          <View accessible className="flex-row items-center gap-2 px-5 pt-3 pb-6">
            <Icon name="check" size={20} color="success" />
            <Text className="shrink text-[15px]/[20px] text-success">
              {resolution.resolvedBy === access?.userId ? t("Resolved by you") : t("Resolved by {name}", { name: resolution.resolvedByDisplayName || t("Participant") })}{` · ${ago(resolution.resolvedAt).short}`}
            </Text>
          </View>
        )}
      </SheetScroll>
      {opened && <FullPicture address={opened.address} label={opened.label} size={opened.size} onClose={() => setFull(undefined)} />}
    </View>
  );
}

function Message({ message, reader, load, held, isGoal, onOpen, onLink, onLayout }: { message: CommentMessage; reader?: string | null; load: LoadPicture; held: string[]; isGoal: boolean; onOpen: OpenPicture; onLink: (address: string) => void; onLayout: (event: LayoutChangeEvent) => void }) {
  const { content } = message, author = authorOf(message, reader), { short, words } = ago(message.createdAt);
  return (
    <View onLayout={onLayout} className={`flex-row gap-3 px-5 py-3 ${isGoal ? "bg-accent-subtle" : ""}`}>
      {isGoal && <View className="absolute inset-y-0 left-0 w-[3px] bg-accent-text" />}
      <Beside {...author}>
        <View accessible accessibilityLabel={`${author.spoken}, ${words}`} aria-selected={isGoal || undefined}><Author {...author} when={short} /></View>
        {plainText(content) !== "" && (
          <Text className={`text-[15px]/[21px] ${content.state === "visible" ? "text-foreground" : "text-text-secondary"}`}>
            {content.state === "visible" ? <CommentText content={content} onLink={onLink} /> : plainText(content)}
          </Text>
        )}
        {content.state === "visible" && message.attachments?.map(picture => <Attached key={picture.id} picture={picture} near={held.includes(picture.id)} load={load} onOpen={onOpen} />)}
      </Beside>
    </View>
  );
}
