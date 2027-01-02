import { COMMENT_EMOJI, type CommentMessage, type CommentReaction, type CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { countText } from "@reslope/contracts/i18n";
import type { DiscussionFeed } from "@reslope/ui/comments/core/feed";
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type ComponentRef } from "react";
import { AccessibilityInfo, ActivityIndicator, AppState, Keyboard, Pressable, Text, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { ago } from "@/ago";
import { useData } from "@/data";
import { t } from "@/i18n";
import { Again } from "@/parts/again";
import { Alert } from "@/parts/alert";
import { Icon } from "@/parts/icon";
import { FullPicture, type FullPictureProps } from "@/parts/full-picture";
import { HeldMenu, type HeldMenuProps } from "@/parts/held-menu";
import type { MessageProps } from "@/parts/message";
import { Sheet, SheetScroll } from "@/parts/sheet";
import { useHold } from "@/parts/side-sheet";
import { Author, authorOf, Beside, Spot, spotOf } from "@/screens/comment-parts";
import { Attached, type LoadPicture, type OpenPicture } from "@/screens/comment-picture";
import { CommentText, plainText } from "@/screens/comment-text";
import type { Goal } from "@/screens/comment-list";
import type { Places } from "@/screens/comment-places";
import { EmojiList } from "@/screens/emoji-list";
import { phoneClock, type Reacting } from "@/screens/comments";
import { useSights } from "@/screens/sights";
import { seen } from "@/theme";

/** The pictures of what is on the screen and the last few before them. Each can have megabytes, and a thread any number of them. */
export function hold(before: string[], seen: CommentMessage[]) {
  const now = seen.flatMap(({ attachments = [] }) => attachments.map(({ id }) => id)), next = [...before.filter(id => !now.includes(id)).slice(-4), ...now];
  return next.join() === before.join() ? before : next;
}

/** One thread with all that was said in it. What was on the screen for a moment counts as read. */
export function Thread({ row: { thread, messages: { items, nextCursor }, permissions }, feed, onSee, load, places: kept, footer, sent, goal, onGo, onLink, missed, editing, reacting, onReact, onEdit, onDelete }: { row: CommentThreadDetail; feed: DiscussionFeed; onSee: (ids: string[]) => void; load: LoadPicture; /** Where it was before the phone turned. */ places: Places; /** Something is below it. */ footer: boolean; /** The last reply of this person. The thread goes to its end once it is there. */ sent?: string; /** The person came for this one. */ goal?: Goal; /** To the place in the artifact. */ onGo?: () => void; onLink?: (address: string) => Promise<void>; /** Why it is not there. */ missed?: { text: string; action?: MessageProps["action"] }; /** The comment that the person changes. */ editing?: string; reacting?: Reacting; onReact: (message: CommentMessage, emoji: string) => void; onEdit: (message: CommentMessage) => void; /** True once it is deleted. */ onDelete: (message: CommentMessage) => Promise<boolean> }) {
  const [held, setHeld] = useState<string[]>([]);
  const see = (ids: string[]) => { onSee(ids); setHeld(before => hold(before, items.filter(({ id }) => ids.includes(id)))); };
  const [full, setFull] = useState<Omit<FullPictureProps, "onClose"> & { id: string }>();
  // It goes with its comment.
  const opened = full && items.some(({ content, attachments }) => content.state === "visible" && attachments?.some(({ id }) => id === full.id)) ? full : undefined;
  /** The comment that the person chooses an emoji for. Each time the list begins anew. */
  const [choice, setChoice] = useState<{ id: string; open: boolean; time: number }>(), about = choice && items.find(({ id }) => id === choice.id), chooses = Boolean(choice?.open && about && permissions.canReply), closeList = () => setChoice(now => now && { ...now, open: false });
  const { access, busy, problem } = useSyncExternalStore(feed.subscribe, feed.getState), { behind, onTouch, onBox, onScroll, onThing } = useSights(see, items.map(({ id }) => id), Boolean(opened) || chooses);
  const { openLink } = useData(), leads = onLink ?? openLink, spot = spotOf(thread), { resolution } = thread;
  const scroll = useRef<ComponentRef<typeof SheetScroll>>(null), isThere = items.some(({ id }) => id === sent), [last, setLast] = useState({ sent, isNew: false }), came = last.isNew && isThere;
  // One that was there already has only another wording.
  if (last.sent !== sent) setLast({ sent, isNew: !isThere });
  // Under a picture it stays where it is, also for later.
  const follow = useEffectEvent(() => { if (!opened) { kept.leave(thread.id); scroll.current?.scrollToEnd(); } });
  useEffect(() => { if (came) follow(); }, [came, sent]);
  const found = goal && items.some(({ id }) => id === goal.message), arrived = useEffectEvent(() => goal?.onThere?.());
  useEffect(() => {
    if (!found) return;
    // Nobody sees it while the app is away.
    const tell = () => { if (phoneClock.visible()) { remove(); arrived(); } }, { remove } = AppState.addEventListener("change", tell);
    tell();
    return remove;
  }, [found]);
  // Once: its pictures can move it later, under the hand of the person.
  const goGoal = (y: number) => {
    // A frame later: Android runs the order to scroll before it places the replies that just came, and would stop at the old end.
    if (!goal?.message || !kept.goes(goal.message)) return;
    kept.leave(thread.id);
    requestAnimationFrame(() => scroll.current?.scrollTo({ y: Math.max(0, y - 60), animated: false }));
  };
  /** There while the app goes to the edited comment: until the person moves the list or the edit ends. `to` is where it has gone, as a phone that has turned can place the comment much later. */
  const aim = useRef<{ to?: number }>(undefined), was = useRef<{ y: number; height: number; box: number }>(undefined);
  const places = useRef(new Map<string, number>()), goEdited = (y = 0) => {
    const to = Math.max(0, y - 12);
    if (!aim.current || aim.current.to === to) return;
    aim.current.to = to;
    kept.leave(thread.id);
    // A frame later, as above.
    requestAnimationFrame(() => { if (aim.current?.to === to) scroll.current?.scrollTo({ y: to }); });
  }, goFirst = useEffectEvent((id: string) => goEdited(places.current.get(id)));
  const onMove = ({ nativeEvent: { contentSize: { height }, layoutMeasurement: { height: box }, contentOffset: { y } } }: NativeSyntheticEvent<NativeScrollEvent>) => {
    const before = was.current, there = Math.min(aim.current?.to ?? 0, Math.max(0, height - box));
    was.current = { y, height, box };
    // As in `usePlaces`: what was at its place and leaves it without a new size was moved by somebody.
    if (aim.current?.to !== undefined && before?.height === height && before.box === box && Math.abs(before.y - there) <= 2 && Math.abs(y - there) > 2) aim.current = undefined;
  };
  useEffect(() => {
    if (!editing) return;
    aim.current = {};
    // Once the keyboard is there, or it would lie behind it.
    const timer = setTimeout(() => goFirst(editing), 500);
    return () => { clearTimeout(timer); aim.current = undefined; };
  }, [editing]);
  /** It stays while its question closes: an iPhone still shows the words. */
  const [asked, setAsked] = useState<{ message: CommentMessage; open: boolean }>(), answer = () => setAsked(now => now && { ...now, open: false });
  const doomed = items.find(({ id }) => id === asked?.message.id) ?? asked?.message;
  /** The browser over the app. */
  const [away, setAway] = useState(false);
  useHold(Boolean(opened) || chooses || asked?.open === true || away);
  const why = missed?.text;
  useEffect(() => { if (why) AccessibilityInfo.announceForAccessibility(why); }, [why]);
  const more = () => { feed.clearProblem(); void feed.loadReplies(); };
  return (
    <View onLayout={onBox} onTouchStart={() => { onTouch(); setAway(false); }} className="flex-1">
      <SheetScroll ref={scroll} footer={footer} onContentSizeChange={(_, high) => kept.onHeight(thread.id, high, scroll.current)} onScrollBeginDrag={() => { aim.current = undefined; kept.release(thread.id); }} onScroll={event => { onScroll(event); onMove(event); kept.onScroll(thread.id, event); }} scrollEventThrottle={100}>
        {spot && (onGo ? <Pressable accessibilityRole="button" accessibilityLabel={t("Show this part: {part}", { part: spot })} onPress={onGo} className="min-h-12 justify-center px-5 active:opacity-60"><Spot>{spot}</Spot></Pressable>
          : <View className="px-5 pt-1 pb-2"><Spot>{spot}</Spot></View>)}
        {missed && <Text className="px-5 pb-2 text-xs text-text-secondary">{missed.text}</Text>}
        {missed?.action && <Pressable accessibilityRole="button" onPress={missed.action.onPress} className="min-h-12 justify-center px-5 active:opacity-60"><Text className="text-base font-medium text-foreground">{missed.action.label}</Text></Pressable>}
        {/* All emoji and the question close the keyboard first: an iPhone leaves it over that list, and after the question over the page, until a tap there. */}
        {items.map(message => <Message key={message.id} message={message} reader={access?.userId} load={load} held={held} onOpen={({ id, width, height }, address, label) => setFull({ id, address, label, size: { width, height } })} onLink={address => { setAway(true); void behind(leads(address)).finally(() => setAway(false)); }} isGoal={message.id === goal?.message} isEdited={message.id === editing} may={permissions.messages[message.id]} reacting={reacting?.message === message.id ? reacting : undefined} onReact={permissions.canReply ? onReact : undefined} onAll={() => { Keyboard.dismiss(); setChoice(now => ({ id: message.id, open: true, time: (now?.time ?? 0) + 1 })); }} onEdit={onEdit} onDelete={() => { Keyboard.dismiss(); setAsked({ message, open: true }); }} onLayout={event => { onThing(message.id)(event); places.current.set(message.id, event.nativeEvent.layout.y); if (message.id === goal?.message) goGoal(event.nativeEvent.layout.y); if (message.id === editing && aim.current?.to !== undefined) goEdited(event.nativeEvent.layout.y); }} />)}
        {nextCursor && (problem ? <View className="px-5"><Again text={t("Some replies didn’t load.")} onPress={more} /></View> : (
          <View className="min-h-12 justify-center px-5">
            {busy ? <ActivityIndicator accessibilityLabel={t("Loading…")} colorClassName="accent-text-secondary" />
              : <Pressable accessibilityRole="button" onPress={more} className="min-h-12 justify-center active:opacity-60"><Text className="text-center text-base font-medium text-foreground">{t("Load more replies")}</Text></Pressable>}
          </View>
        ))}
        {resolution.status === "resolved" && (
          <View accessible className="flex-row items-center gap-2 px-5 pt-3 pb-6">
            <Icon name="check" size={20} color="success" />
            <Text className="shrink text-md text-success">
              {resolution.resolvedBy === access?.userId ? t("Resolved by you") : t("Resolved by {name}", { name: resolution.resolvedByDisplayName || t("Participant") })}{` · ${ago(resolution.resolvedAt).short}`}
            </Text>
          </View>
        )}
      </SheetScroll>
      <Alert open={asked?.open ?? false} title={t("Delete this comment?")} message={doomed?.isRoot && (items.length > 1 || nextCursor) ? t("The replies stay.") : t("You can’t undo this.")} action={t("Delete")} danger onCancel={answer}
        // As it was when the question came: nobody was asked about a later wording.
        onAction={() => { answer(); if (asked) void onDelete(asked.message).then(done => { if (done) AccessibilityInfo.announceForAccessibility(t("This comment was deleted.")); }); }} />
      <Sheet open={chooses} onClose={closeList} title={t("Choose a reaction")} resizable="full" scrolls>
        {choice && <EmojiList key={choice.time} chosen={about?.reactions?.flatMap(({ emoji, reacted }) => reacted ? [emoji] : []) ?? []} onChoose={emoji => { closeList(); if (about) onReact(about, emoji); }} />}
      </Sheet>
      {opened && <FullPicture address={opened.address} label={opened.label} size={opened.size} onClose={() => setFull(undefined)} />}
    </View>
  );
}

/** The reactions as they are once the server has taken the person's tap. */
export function withTap(reactions: CommentReaction[] = [], tap?: Reacting): CommentReaction[] {
  if (!tap) return reactions;
  const { emoji, reacted } = tap, there = reactions.find(each => each.emoji === emoji);
  if (!there) return reacted ? [...reactions, { emoji, count: 1, reacted }] : reactions;
  return there.reacted === reacted ? reactions : reactions.map(each => each === there ? { emoji, count: each.count + (reacted ? 1 : -1), reacted } : each).filter(({ count }) => count > 0);
}

/** A comment leads nowhere. The menu wants an address, and nothing opens it. */
const menuOnly = "https://comment.invalid";

function Message({ message, reader, load, held, isGoal, isEdited, may, reacting, onReact, onAll, onEdit, onDelete, onOpen, onLink, onLayout }: { message: CommentMessage; reader?: string | null; load: LoadPicture; held: string[]; isGoal: boolean; isEdited: boolean; may?: { canEdit: boolean; canDelete: boolean }; reacting?: Reacting; /** Not without the right to it. */ onReact?: (message: CommentMessage, emoji: string) => void; /** To every emoji. */ onAll: () => void; onEdit: (message: CommentMessage) => void; onDelete: () => void; onOpen: OpenPicture; onLink: (address: string) => void; onLayout: (event: LayoutChangeEvent) => void }) {
  const { content } = message, author = authorOf(message, reader), { short, words } = ago(message.createdAt), isMarked = isGoal || isEdited, isEditedBefore = content.state === "visible" && message.editedAt !== null;
  const items: HeldMenuProps["items"] = content.state !== "visible" ? [] : [
    ...(may?.canEdit ? [{ id: "edit", title: t("Edit"), icon: "edit" } as const] : []),
    ...(may?.canDelete ? [{ id: "delete", title: t("Delete"), icon: "delete", danger: true } as const] : []),
  ];
  const reactions = content.state === "visible" ? withTap(message.reactions, reacting) : [], react = (emoji: string) => onReact?.(message, emoji);
  const signs: HeldMenuProps["signs"] & {} = onReact && content.state === "visible" ? [...COMMENT_EMOJI.map(emoji => ({ id: emoji, title: emoji, on: reactions.some(each => each.emoji === emoji && each.reacted) })), { id: "all", title: t("More emoji"), icon: "emoji" }] : [];
  const all = (
    <Pressable accessible={false} className={`flex-row gap-3 px-5 py-3 ${isMarked ? "bg-accent-subtle" : "ios:bg-sheet"}`}>
      {isMarked && <View className="absolute inset-y-0 left-0 w-0.75 bg-accent-text" />}
      <Beside {...author}>
        <View accessible accessibilityLabel={[author.spoken, words, isEditedBefore && t("edited")].filter(Boolean).join(", ")} aria-selected={isMarked || undefined} className={items.length + signs.length ? "pr-10" : ""}><Author {...author} when={short} edited={isEditedBefore} /></View>
        {plainText(content) !== "" && (
          <Text className={`text-md/5.25 ${content.state === "visible" ? "text-foreground" : "text-text-secondary"}`}>
            {content.state === "visible" ? <CommentText content={content} onLink={onLink} /> : plainText(content)}
          </Text>
        )}
        {content.state === "visible" && message.attachments?.map(picture => <Attached key={picture.id} picture={picture} near={held.includes(picture.id)} load={load} onOpen={onOpen} />)}
        {reactions.length > 0 && (
          <View className="flex-row flex-wrap gap-2 pt-1">
            {reactions.map(({ emoji, count, reacted }) => (
              <Pressable key={emoji} accessibilityRole="button" accessibilityLabel={`${emoji}: ${countText(t, count, "{n} reaction", "{n} reactions")}`} aria-selected={reacted} disabled={!onReact} hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }} onPress={() => react(emoji)}
                className={`min-h-8 flex-row items-center gap-1.5 rounded-full border px-3 active:opacity-60 ${reacted ? "border-ring bg-accent-subtle" : "border-border"}`}>
                <Text numberOfLines={1} className="shrink text-md text-foreground">{emoji}</Text><Text className="text-md text-foreground tabular-nums">{count}</Text>
              </Pressable>
            ))}
          </View>
        )}
      </Beside>
    </Pressable>
  );
  return (
    <View onLayout={onLayout}>
      {items.length + signs.length ? <HeldMenu address={menuOnly} button={t("Message actions")} signs={signs} items={items} onItem={id => id === "edit" ? onEdit(message) : id === "delete" ? onDelete() : id === "all" ? onAll() : react(id)}>{all}</HeldMenu> : all}
    </View>
  );
}
