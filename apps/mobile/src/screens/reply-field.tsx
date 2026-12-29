import { COMMENT_LIMITS, type CommentAttachment, type CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { scopeOf, type Composer } from "@reslope/ui/comments/core/composer";
import { statusOf, type DiscussionFeed } from "@reslope/ui/comments/core/feed";
import { hasContent } from "@reslope/ui/comments/core/drafts";
import { MOST_IMAGES } from "@reslope/ui/comments/core/images";
import { typedMention } from "@reslope/ui/comments/core/mentions";
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type ComponentRef } from "react";
import { AccessibilityInfo, ActivityIndicator, Platform, Pressable, Text, TextInput, useWindowDimensions, View } from "react-native";
import type { Person } from "@/comment-answers";
import { t } from "@/i18n";
import { Icon } from "@/parts/icon";
import { hasLostPicture, type createComments } from "@/screens/comments";
import { Spot, spotOf } from "@/screens/comment-parts";
import { plainText } from "@/screens/comment-text";
import { useHold } from "@/parts/side-sheet";
import { Pictures } from "@/screens/reply-pictures";
import { People, usePeople } from "@/screens/people";

interface Props {
  comments: ReturnType<typeof createComments>;
  composer: Composer;
  /** Without it this is a new comment. */
  thread?: CommentThreadDetail;
  /** Whether the person may still write here. */
  may: boolean;
  feed: DiscussionFeed;
  /** Somebody has deleted the thread. */
  gone?: boolean;
  /** It stayed with an older version, which the link does not show any more. */
  older?: boolean;
  /** The person wants to choose the place that this new comment is about. */
  onPick?: () => void;
  /** To the newest version, where new comments go. */
  onward?: () => Promise<void>;
  /** The person is going to write at once. */
  focus?: boolean;
  /** They have written here until now. */
  typing?: boolean;
  onTyping?: (on: boolean) => void;
  /** Whose discussion it is, if it is not the artifact's own. */
  to?: string;
}

/** What the person answers in a thread, or a new comment. It is kept as it is typed. Where they may not answer any more it can still be copied. */
export function ReplyField({ comments, composer, thread, may, feed, gone = false, older, onPick, onward, focus: asked, typing = false, onTyping, to }: Props) {
  const [goesOn] = useState(typing), focus = asked || goesOn;
  const { target, text, sending, uploads, uploading, saved, conflict } = useSyncExternalStore(composer.subscribe, composer.getState), { busy } = useSyncExternalStore(feed.subscribe, feed.getState);
  const { unsent, unkept } = useSyncExternalStore(comments.subscribe, comments.now), field = useRef<ComponentRef<typeof TextInput>>(null), [focused, setFocused] = useState(false), [leaves, setLeaves] = useState(false);
  const place = comments.spot(composer), { body } = text, edited = thread && target?.kind === "edit" ? target.message.id : undefined, label = edited ? t("Edit comment") : thread ? t("Reply") : t("Add a comment"), failure = unsent?.get(composer), cause = failure?.text.body === body && failure.text.images === text.images ? failure.cause : undefined, status = statusOf(cause), isGone = hasLostPicture(text, failure);
  // The page can have chosen another place than the person meant, and this is all that a screen reader says before they write.
  const spoken = [label, to, place && spotOf(place), place?.file].filter(Boolean).join(", ");
  const now = edited ? thread!.messages.items.find(({ id }) => id === edited) : undefined, lost = now && (now.content.state === "deleted" ? t("This comment was deleted.") : thread!.permissions.messages[now.id]?.canEdit === false && t("You can’t change this comment any more."));
  const some = text.images.length + uploads.length;
  const over = gone ? older ? t("There’s a newer version. Replies can’t go to this thread any more.") : t("This thread is gone.") : lost ? lost : may ? undefined : thread ? t("You can’t reply here any more.")
    : !onward ? t("You can’t comment here any more.")
      : [place ? t("There’s a newer version. Your comment goes there, about the whole artifact.") : t("There’s a newer version. New comments go there."), some > 0 && t("Add its pictures again.")].filter(Boolean).join(" ");
  const unsaved = status === 400 && text.mentions.length ? t("Not saved. Somebody you named has another name now or can’t be named here. Delete the name and choose them again.") : [0, 502, 504].includes(status) ? t("No answer from the server. The change may have been saved.") : t("Could not save the change.");
  const line = over ?? (isGone ? t("A picture is not on the server any more. Remove it and add it again.") : conflict ? edited ? t("Latest saved comment:") : thread ? t("This reply was changed somewhere else.") : t("This comment was changed somewhere else.") : cause ? edited ? unsaved : status === 400 && text.mentions.length ? t("Not sent. Somebody you named has another name now or can’t be named here. Delete the name and choose them again.") : status >= 500 ? t("Not sent. The server had a problem.") : status ? t("Not sent. Try again.") : t("Not sent. No answer from the server.")
    : unkept && !saved && hasContent({ body, attachments: text.images }) ? t("Your phone has no space left. This text is gone when the app closes.") : undefined);
  const [choosing, setChoosing] = useState(false), [unread, setUnread] = useState<{ target: typeof target; count: number }>(), isLarge = useWindowDimensions().fontScale > 1.3;
  const full = some >= MOST_IMAGES, isMissing = unread && unread.target === target && unread.count > 0, failed = uploads.some(({ problem }) => problem);
  const note = isMissing ? unread.count > 1 ? t("{n} pictures can’t be read, so they were not added.", { n: unread.count }) : t("This picture can’t be read, so it was not added.") : full ? t("A comment can have 4 pictures.") : undefined;
  const news = line ?? (failed ? t("A picture didn’t upload.") : note);
  useEffect(() => { if (news) AccessibilityInfo.announceForAccessibility(news); }, [news]);
  async function choose(instead?: CommentAttachment) {
    setChoosing(true);
    setUnread(undefined);
    setUnread({ target, count: await comments.add(composer, instead).catch(() => 1) });
    setChoosing(false);
  }
  // The phone's pictures lie over it.
  useHold(choosing);
  // Android's sheet is a window of its own, and the system shows no keyboard for one that is not in front yet.
  useEffect(() => {
    if (!focus || Platform.OS !== "android") return;
    const timer = setTimeout(() => field.current?.focus(), 300);
    return () => clearTimeout(timer);
  }, [focus]);
  // It goes by itself when its pictures are there.
  const waits = comments.waits(composer), isOnItsWay = sending || waits;
  const mayType = target && !isOnItsWay, mayAdd = mayType && !over && !choosing, maySend = mayType && !busy && !over && !conflict && !comments.lacks(composer) && !failed && (uploading || hasContent({ body, attachments: text.images }));
  const [caret, setCaret] = useState<number>(), moveTo = useRef<number>(null), at = mayType && text.mentions.length < 20 ? typedMention(body, caret ?? body.length) : null;
  const people = usePeople(comments.people, target && scopeOf(target), at?.query);
  function name(person: Person) {
    moveTo.current = composer.mention(person, at!.from, caret ?? body.length);
    // An iPhone does not say where the caret is after a change that nobody typed.
    if (moveTo.current !== null) setCaret(moveTo.current);
  }
  useEffect(() => {
    if (moveTo.current !== null) field.current?.setSelection(moveTo.current, moveTo.current);
    moveTo.current = null;
  }, [body]);
  // The person has chosen another comment to change, or is done with it. One that was begun earlier only waits.
  const [wasEdited, setWasEdited] = useState(edited), turned = useRef(false);
  // The field that the person was typing in. An iPhone closes the keyboard if it goes before the next one has the focus.
  const [holds, setHolds] = useState<string>();
  if (edited !== wasEdited) {
    setWasEdited(edited);
    setHolds(Platform.OS === "ios" && edited && focused ? wasEdited ?? "own" : undefined);
    setFocused(false);
    setCaret(undefined);
  }
  const turn = useEffectEvent(() => {
    if (!edited) { onTyping?.(false); return field.current?.blur(); }
    setCaret(body.length);
    field.current?.focus();
    field.current?.setSelection(body.length, body.length);
  });
  useEffect(() => {
    if (!turned.current) { turned.current = true; return; }
    // The menu has the screen until it is gone.
    const timer = setTimeout(turn, 300);
    return () => clearTimeout(timer);
  }, [edited]);
  return (
    <View className="gap-2 px-4 pt-2 pb-2">
      {edited && (
        <View className="flex-row items-center gap-2 pl-1">
          <Icon name="edit" size={18} color="text-secondary" />
          <Text className="flex-1 text-[15px]/[20px] font-medium text-foreground">{label}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t("Cancel")} disabled={sending} onPress={() => void comments.decide(composer, false)} className="-my-1 size-11 items-center justify-center active:opacity-60"><Icon name="close" size={18} color="text-secondary" /></Pressable>
        </View>
      )}
      {line && <Text maxFontSizeMultiplier={1.6} className={`px-1 text-[13px]/[18px] ${over ? "text-text-secondary" : "text-destructive"}`}>{line}</Text>}
      {onward && over && <Pressable accessibilityRole="button" disabled={leaves || sending} onPress={() => { setLeaves(true); void onward().finally(() => setLeaves(false)); }} className="min-h-12 justify-center self-start px-1 active:opacity-60 disabled:opacity-64"><Text maxFontSizeMultiplier={1.6} className="text-base font-medium text-foreground">{t("Open the newer version")}</Text></Pressable>}
      {note && !over && <Text maxFontSizeMultiplier={1.6} className="px-1 text-[13px]/[18px] text-text-secondary">{note}</Text>}
      {place && (
        <View className="flex-row items-center gap-2 pl-1">
          <View className="flex-1"><Spot file={place.file}>{spotOf(place)}</Spot></View>
          {place.leave && <Pressable accessibilityRole="button" accessibilityLabel={t("Comment on the whole artifact")} onPress={place.leave} className="size-11 items-center justify-center active:opacity-60"><Icon name="close" size={18} color="muted-foreground" /></Pressable>}
        </View>
      )}
      {edited && conflict?.content.state === "visible" && !over && <Text numberOfLines={4} className="px-1 text-[15px]/[20px] text-text-secondary">{plainText(conflict.content)}</Text>}
      {conflict && !over && (
        <View className="flex-row flex-wrap gap-x-5 px-1">
          {[{ label: edited ? t("Save mine") : t("Send mine"), mine: true }, { label: t("Keep the other"), mine: false }].map(({ label, mine }) => (
            <Pressable key={label} accessibilityRole="button" disabled={sending || busy} onPress={() => void comments.decide(composer, mine)} className="min-h-12 justify-center active:opacity-60 disabled:opacity-64"><Text className="text-base font-medium text-foreground">{label}</Text></Pressable>
          ))}
        </View>
      )}
      {people.length > 0 && <People people={people} onChoose={name} />}
      <View className="flex-row items-end gap-1">
        {onPick && !over && <Pressable accessibilityRole="button" accessibilityLabel={t("Comment on a place")} disabled={!comments.moves(composer)} onPress={onPick} className="-ml-2 size-12 items-center justify-center rounded-full active:opacity-60 disabled:opacity-40"><Icon name="comment" color="text-secondary" /></Pressable>}
        {/* The space around the text belongs to the field, or long text would run under its border. So all of it takes the tap. */}
        <Pressable accessible={false} onPress={() => field.current?.focus()} className={`flex-1 rounded-[26px] border py-3 pl-5 android:bg-bg-active ${focused ? "border-ring" : "border-border-field android:border-transparent"}`}>
          {some > 0 && <Pictures comments={comments} images={text.images} uploads={uploads} composer={composer} disabled={sending} onAdd={mayAdd ? choose : undefined} />}
          {/* Large text has the whole width, and the buttons a line of their own. */}
          <View className={`flex-row items-end justify-end ${isLarge ? "flex-wrap" : ""}`}>
            {/* Each text has a field of its own: a phone says a moment later what was typed, and that would land in the other one. */}
            <TextInput key={edited ?? "own"} ref={field} accessibilityLabel={spoken} placeholder={label} placeholderTextColorClassName="accent-muted-foreground" multiline disableFullscreenUI autoFocus={focus && !holds && Platform.OS !== "android"} maxLength={COMMENT_LIMITS.body} value={body}
              // Without this the keyboard would close while the reply is on its way.
              onChangeText={next => {
                // The tap on a button makes an iPhone correct the last word, before this is drawn anew.
                if (!mayType || composer.getState().sending || comments.waits(composer) || composer.getState().target !== target) return;
                composer.type(next);
                // What follows an erased text is one of its own, about the version on the screen.
                if (!edited && body.trim() && !next.trim() && !text.images.length && !uploads.length) void comments.decide(composer, false);
              }} onFocus={() => { setHolds(undefined); setFocused(true); onTyping?.(true); }} onBlur={() => { setFocused(false); onTyping?.(false); }} onSelectionChange={({ nativeEvent: { selection } }) => setCaret(selection.end)}
              className={`p-0 text-[16px] text-foreground ${some ? "max-h-22" : "max-h-35"} ${isLarge ? "mb-2 w-full pr-5" : "mb-1 flex-1"}`} />
            {/* It hears nothing more, so that late words are lost and do not land in the other text. */}
            {holds && <TextInput key={holds} value="" multiline accessibilityElementsHidden className="absolute size-px opacity-0" />}
            {comments.canAdd() && (
              <Pressable accessibilityRole="button" accessibilityLabel={full ? `${t("Add pictures")}. ${t("A comment can have 4 pictures.")}` : t("Add pictures")} aria-busy={choosing} disabled={!mayAdd || full} onPress={() => void choose()} className="-my-2 size-11 items-center justify-center rounded-full active:opacity-60 disabled:opacity-40 android:size-12">
                {choosing ? <ActivityIndicator colorClassName="accent-text-secondary" /> : <Icon name="picture" color="text-secondary" />}
              </Pressable>
            )}
            <Pressable accessibilityRole="button" accessibilityLabel={waits ? t("Sending when the pictures are there") : edited ? t("Save") : t("Send")} aria-busy={isOnItsWay} disabled={!maySend} onPress={() => void comments.send(composer)} className={`mx-1 -my-2 size-11 items-center justify-center rounded-full active:opacity-80 ${maySend ? "bg-foreground" : "ios:bg-bg-active"}`}>
              {isOnItsWay ? <ActivityIndicator colorClassName="accent-text-secondary" /> : <Icon name={edited ? "check" : "send"} size={20} color={maySend ? "background" : "muted-foreground"} />}
            </Pressable>
          </View>
        </Pressable>
      </View>
    </View>
  );
}
