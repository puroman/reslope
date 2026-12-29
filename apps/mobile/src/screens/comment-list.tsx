import { countText } from "@reslope/contracts/i18n";
import type { CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { hasContent } from "@reslope/ui/comments/core/drafts";
import { statusOf, type DiscussionFeed, type FeedState } from "@reslope/ui/comments/core/feed";
import type { Composer } from "@reslope/ui/comments/core/composer";
import { pinOf } from "@reslope/ui/comments/core/overview";
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type ComponentRef, type ReactNode } from "react";
import { ActivityIndicator, Keyboard, Platform, Pressable, Text, View } from "react-native";
import { ago } from "@/ago";
import type { Library, ShareLink } from "@/data";
import { t } from "@/i18n";
import { Again } from "@/parts/again";
import { Button } from "@/parts/button";
import { Icon } from "@/parts/icon";
import type { IconName } from "@/parts/icons";
import { Loading } from "@/parts/loading";
import { Message, type MessageProps } from "@/parts/message";
import type { SheetScroll } from "@/parts/sheet";
import { SideSheet } from "@/parts/side-sheet";
import { Drafts } from "@/screens/comment-drafts";
import { Author, authorOf, Beside, picturesOf, Spot, spotOf } from "@/screens/comment-parts";
import { CommentText, plainText } from "@/screens/comment-text";
import { Thread } from "@/screens/comment-thread";
import type { createComments } from "@/screens/comments";
import { usePlaces } from "@/screens/comment-places";
import { ReplyField } from "@/screens/reply-field";

/** The comment that a person came for, and what hears that they have it before them, or that its thread is gone. `link`: it is in the discussion of that link.
    `page`: the browser's way there. */
export interface Goal { thread: string; message: string; link?: ShareLink; page?: string; onThere: () => void; onGone: () => void }

interface Props {
  library: Library;
  comments: ReturnType<typeof createComments>;
  open: boolean;
  onClose: () => void;
  goal?: Goal;
  /** The person wants to choose a place in the artifact for a new comment. Without this it has none to choose. */
  onPick?: () => void;
  /** The person wants to see the place that a thread is about. */
  onGo?: (thread: CommentThreadDetail) => void;
  /** Why the page is not at the place of a thread, and what the person can do. */
  missed?: { thread: string; text: string; action?: MessageProps["action"] };
  /** The person goes on with a comment about a place in another version. Says why that does not open. */
  onVisit?: Parameters<Props["comments"]["resume"]>[1];
  /** Opens the newest version, and the comments there. Says why not. */
  onNewest?: () => Promise<object | undefined>;
  /** They have chosen one, and write now. */
  writes?: boolean;
  /** Opens a link of a comment. Ends as `openLink` does, which does it without this. */
  onLink?: (address: string, thread: CommentThreadDetail) => Promise<void>;
  /** To where the person came from. The thread of the goal leads there, not to the list. */
  onLeave?: () => void;
  /** They are beside the page, and not in a sheet over it. */
  side?: boolean;
  /** How high the sheet is when it opens. */
  height?: "half" | "full";
  testID?: string;
}

const never = () => () => {};
/** What slides away counts as read no more. */
const unseen = () => {};
/** Where somebody has begun to write. */
function begun(composer: Composer) {
  const { target, text, uploads } = composer.getState();
  return hasContent({ body: text.body, attachments: text.images }) || uploads.length ? target : undefined;
}
/** It has nothing to show, and nothing more to say than that. */
const isBare = (list?: FeedState) => list?.drawn && !list.rows.length && !list.loading && !list.problem && !list.arrived;
const useFeedState = (feed?: DiscussionFeed) => useSyncExternalStore(feed?.subscribe ?? never, () => feed?.getState());

/** The comments of an artifact in a sheet over it or a panel beside it: the open ones, and below them the resolved ones if the person wants to see them. */
export function Comments({ library: { name }, comments, open, onClose, goal, onPick, onGo, onVisit, onNewest, missed, writes: focus, onLink, onLeave, side = false, height = "half", testID }: Props) {
  const { canRead, problem, open: feed, resolved, withResolved = false, said, fresh, begun: waiting = [], sent, goal: aim, reacting, ...now } = useSyncExternalStore(comments.subscribe, comments.now);
  const last = open ? undefined : now.last, composer = last ? last.composer : now.composer;
  const list = useFeedState(feed), old = useFeedState(resolved), unread = useSyncExternalStore(comments.unread.subscribe, comments.unread.getState).messages;
  useEffect(() => {
    comments.look(open, goal);
    return () => comments.look(false);
  }, [comments, open, goal]);
  const { link } = comments, to = link && [t("Shared discussion"), link.name].filter(Boolean).join(" · ");
  const isGone = statusOf(aim?.problem) === 404 || link && canRead === false, lost = useEffectEvent(() => goal?.onGone());
  useEffect(() => { if (isGone) lost(); }, [isGone]);
  // An older server does not count them.
  const counts = list?.counts, shown = canRead && list?.drawn && !aim, some = shown && (withResolved || counts?.resolved !== 0), count = shown ? counts?.open ?? list.total : 0;
  // One that is gone stays until the person leaves it, if there is something they wrote.
  const answers = useSyncExternalStore(composer?.subscribe ?? never, () => composer && begun(composer)), writes = answers && "thread" in answers ? answers.thread : undefined;
  const changed = useSyncExternalStore(composer?.subscribe ?? never, () => { const now = composer?.getState().target; return now?.kind === "edit" ? now.message.id : undefined; });
  const begins = useSyncExternalStore(fresh?.subscribe ?? never, () => Boolean(fresh && begun(fresh)));
  /** The new comment is about no place yet, and can be. */
  const free = useSyncExternalStore(fresh?.subscribe ?? never, () => Boolean(fresh && comments.moves(fresh) && !comments.spot(fresh)));
  const from = last?.list ?? (old?.selected ? resolved : feed), there = last?.row ?? old?.selected ?? list?.selected, thread = canRead && (there ?? writes);
  const isOpen = thread && thread.thread.resolution.status === "open", may = there && thread && thread.permissions[isOpen ? "canResolve" : "canReopen"];
  const mayBegin = list?.access?.canCreate === true, /** There is a newer version, and new comments go there. */ onward = !mayBegin && list?.access?.canReply && onNewest ? () => comments.moveOn(onNewest) : undefined;
  const scroll = useRef<ComponentRef<typeof SheetScroll>>(null), places = usePlaces(side, open), seen = useRef<string>(undefined);
  const go = (to: { y: number; animated?: boolean }) => { places.leave("list"); scroll.current?.scrollTo(to); };
  /** Once for each comment: later it is where the list has it. */
  const onSent = (y: number) => {
    if (seen.current !== sent) go({ y });
    seen.current = sent;
  };
  // One that has come meanwhile is above what the person sees.
  const had = useRef(0), toStart = useEffectEvent(() => go({ y: 0, animated: false }));
  useEffect(() => {
    if (waiting.length > had.current) toStart();
    had.current = waiting.length;
  }, [waiting.length]);
  /** The field that the person went to, and whether it has the keyboard. It has it again where the phone makes it anew. */
  const [typing, setTyping] = useState<{ at?: string; on: boolean }>(), at = !open ? undefined : thread ? thread.thread.id : "new", typed = { typing: typing?.on === true && typing.at === at, onTyping: (on: boolean) => setTyping({ at, on }) };
  if (typing && typing.at !== at) setTyping(undefined);
  /** Something is written there, or a comment is being changed. */
  const isWriting = Boolean(thread ? changed || writes : begins), ios = Platform.OS === "ios";
  /** The phone has turned since they opened. Then only a field that still has the keyboard gets it. */
  const [since, setSince] = useState({ open, side, turned: false });
  if (since.open !== open || since.side !== side) {
    const turned = since.open === open;
    setSince({ open, side, turned });
    // An iPhone can say in a turn that the field has lost the keyboard, which is still up. Once the person has closed it, it stays closed.
    if (ios && turned && at && (typing || isWriting) && Keyboard.isVisible()) setTyping({ at, on: true });
  }
  const isTall = typed.typing || ios && since.turned && isWriting;
  const field = thread ? from && composer && (isOpen || changed || writes) && (thread.permissions.canReply || writes) && <ReplyField key={thread.thread.id} comments={comments} composer={composer} thread={thread} may={thread.permissions.canReply} feed={from} gone={!there} older={Boolean(link && onward) && thread.space.versionId === comments.version} to={to} {...typed} />
    : shown && feed && (fresh && (mayBegin || begins || onward) ? <ReplyField key="new" comments={comments} composer={fresh} may={mayBegin} feed={feed} onPick={onPick} onward={onward} focus={focus && !since.turned} to={to} {...typed} />
      : list.access?.canCreate === false && <Text className="px-5 py-4 text-center text-[15px]/[20px] text-text-secondary">{t("You can read these comments, but not write one.")}</Text>);
  // Whoever writes sees all the time who will read it.
  const footer = to && (thread || shown) ? <><Text numberOfLines={2} className="px-5 pt-2 text-[13px]/[18px] font-medium text-text-secondary">{to}</Text>{field}</> : field;
  return (
    <SideSheet side={side} open={open} onClose={onClose} title={t("Comments")} count={count || undefined} resizable={isTall ? "full" : height} scroll={scroll} scrolled={{ onScroll: event => places.onScroll("list", event), onScrollBeginDrag: () => places.release("list"), onContentSizeChange: (_, high) => places.onHeight("list", high, scroll.current) }} testID={testID} over={thread && from ? {
      ...(aim && onLeave ? { back: t("Back"), onBack: onLeave } : { back: t("Back to comments"), onBack: () => comments.choose(from, null) }),
      content: <Thread key={thread.thread.id} row={thread} feed={from} goal={aim && goal} onSee={open ? comments.unread.see : unseen} load={comments.picture} places={places} footer={side || Boolean(footer)} sent={sent} onLink={onLink && (address => onLink(address, thread))} onGo={onGo && (() => onGo(thread))} missed={missed?.thread === thread.thread.id ? missed : undefined} editing={changed} reacting={reacting} onReact={(message, emoji) => void comments.react(from, thread, message, emoji)} onEdit={comments.edit} onDelete={message => comments.remove(from, thread, message)} />,
      button: may ? { label: isOpen ? t("Resolve") : t("Reopen"), busy: from.getState().busy, onPress: () => void comments.end(from, thread, isOpen === true) } : undefined,
    } : undefined} footer={footer} message={said && <Message key={said.key} text={said.text} action={said.action} onDone={comments.hush} />} button={some ? {
      icon: "filter", label: t("Filter"),
      menu: [{ items: [{ title: counts ? t("Show resolved ({n})", { n: counts.resolved }) : t("Show resolved"), on: withResolved, onPress: () => comments.showResolved(!withResolved) }] }],
    } : undefined}>
      {isGone ? <><Notice icon="missing" title={t("You can’t open this discussion any more")} />{canRead === false && waiting.length > 0 && <Drafts comments={comments} drafts={waiting} over />}</>
        : canRead === false ? <Notice icon="comments" title={t("You can’t read these comments")} text={t("They may be turned off, or open to members only.")} />
        : aim ? <Missing name={name} problem={aim.problem} again={comments.seek} />
        : !feed || !list || !shown ? <Missing name={name} problem={canRead ? list?.problem?.cause : problem} again={canRead && feed ? feed.refresh : comments.again} />
          : (
            <View className="pb-6">
              {link && <Text className="px-5 pt-1 pb-2 text-[15px]/[21px] text-text-secondary">{t("This link has its own comments. Readers of other links do not see them.")}</Text>}
              {waiting.length > 0 && <Drafts comments={comments} drafts={waiting} onVisit={onVisit} />}
              {list.arrived > 0 && list.rows.length > 0 && (
                <Pressable accessibilityRole="button" onPress={() => void feed.refresh()} className="min-h-12 items-center justify-center px-5 active:opacity-60">
                  <Text className="text-base font-medium text-accent-text">{countText(t, list.arrived, "{n} new comment", "{n} new comments")}</Text>
                </Pressable>
              )}
              <Rows feed={feed} status="open" onChoose={comments.choose} unread={new Set(unread.map(({ threadId }) => threadId))} sent={sent} onSent={onSent} />
              {isBare(list) && (!withResolved || isBare(old)) && (
                // Who has never written here does not know the icon beside the field.
                <Notice icon="comments" title={counts?.resolved ? t("No open comments") : t("No comments yet")}>{!counts?.resolved && mayBegin && free && onPick && <Button label={t("Comment on a place")} onPress={onPick} />}</Notice>
              )}
              {withResolved && resolved && !isBare(old) && (
                <>
                  <Text accessibilityRole="header" className="px-5 pt-5 pb-2 text-[13px]/[18px] font-medium text-text-secondary">{t("Resolved")}</Text>
                  <Rows feed={resolved} status="resolved" onChoose={comments.choose} />
                </>
              )}
            </View>
          )}
    </SideSheet>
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

/** The rows that are there, and the way to those that are not. A thread that has changed its status waits for the other list. */
function Rows({ feed, status, onChoose, unread, sent, onSent }: { feed: DiscussionFeed; status: "open" | "resolved"; onChoose: Props["comments"]["choose"]; unread?: ReadonlySet<string>; /** The last comment of this person, and what hears where it is. */ sent?: string; onSent?: (y: number) => void }) {
  const { rows: all, access, hasMore, loading, problem } = useFeedState(feed)!, rows = all.filter(({ thread }) => thread.resolution.status === status);
  return (
    <>
      {rows.map(row => {
        const isSent = Boolean(sent) && row.messages.items[0]?.id === sent;
        // Made anew once it is that one, because only a new row says where it is.
        return <Row key={isSent ? "sent" : row.thread.id} onPlace={isSent ? onSent : undefined} row={row} reader={access?.userId} unread={unread?.has(row.thread.id)} onPress={() => onChoose(feed, row)} />;
      })}
      {problem ? <View className="px-5"><Again text={t("Some comments didn’t load.")} onPress={() => void feed.refresh()} /></View>
        : (hasMore || loading && !rows.length) && (
          <View className="min-h-12 justify-center px-5">
            {loading ? <ActivityIndicator accessibilityLabel={t("Loading…")} colorClassName="accent-text-secondary" />
              : <Pressable accessibilityRole="button" onPress={() => void feed.loadMore()} className="min-h-12 justify-center active:opacity-60"><Text className="text-center text-base font-medium text-foreground">{t("Load more comments")}</Text></Pressable>}
          </View>
        )}
    </>
  );
}

/** The first comment of a thread, with where it is and what came of it. */
function Row({ row, reader, unread = false, onPress, onPlace }: { row: CommentThreadDetail; reader?: string | null; unread?: boolean; onPress: () => void; onPlace?: (y: number) => void }) {
  const [first] = row.messages.items, spot = spotOf(row.thread), { short, words } = ago(row.thread.createdAt), { replies, more } = pinOf(row), author = authorOf(first, reader);
  const notes = [picturesOf(first), more ? t("{n} replies", { n: `${replies}+` }) : replies > 0 && countText(t, replies, "1 reply", "{n} replies")].filter(Boolean).join(" · ");
  const text = first ? plainText(first.content) : "";
  return (
    <Pressable accessibilityRole="button" onPress={onPress} onLayout={onPlace && (({ nativeEvent: { layout } }) => onPlace(layout.y))} accessibilityLabel={[author.spoken, words, unread && t("Unread"), spot, text, notes].filter(Boolean).join(", ")} className="flex-row gap-3 px-5 py-3 active:bg-bg-active">
      <Beside {...author}>
        <Author {...author} when={short} unread={unread} />
        {spot && <Spot>{spot}</Spot>}
        {text !== "" && <Text numberOfLines={4} className={`text-[15px]/[21px] ${first!.content.state === "visible" ? "text-foreground" : "text-text-secondary"}`}>{first!.content.state === "visible" ? <CommentText content={first!.content} /> : text}</Text>}
        {notes !== "" && <Text className="text-[13px]/[18px] text-text-secondary">{notes}</Text>}
      </Beside>
    </Pressable>
  );
}
