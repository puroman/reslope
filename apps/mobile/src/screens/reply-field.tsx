import { COMMENT_LIMITS, type CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { scopeOf, type Composer } from "@reslope/ui/comments/core/composer";
import { statusOf, type DiscussionFeed } from "@reslope/ui/comments/core/feed";
import { typedMention } from "@reslope/ui/comments/core/mentions";
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentRef } from "react";
import { AccessibilityInfo, ActivityIndicator, Platform, Pressable, Text, TextInput, View } from "react-native";
import type { Person } from "@/comment-answers";
import { t } from "@/i18n";
import { Icon } from "@/parts/icon";
import type { createComments } from "@/screens/comments";
import { Spot, spotOf } from "@/screens/comment-parts";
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
  /** The person wants to choose the place that this new comment is about. */
  onPick?: () => void;
  /** The person is going to write at once. */
  focus?: boolean;
}

/** What the person answers in a thread, or a new comment. It is kept as it is typed. Where they may not answer any more it can still be copied. */
export function ReplyField({ comments, composer, thread, may, feed, gone = false, onPick, focus }: Props) {
  const { target, text, sending, saved, conflict } = useSyncExternalStore(composer.subscribe, composer.getState), { busy } = useSyncExternalStore(feed.subscribe, feed.getState);
  const { unsent, unkept } = useSyncExternalStore(comments.subscribe, comments.now), field = useRef<ComponentRef<typeof TextInput>>(null), [focused, setFocused] = useState(false);
  const place = comments.spot(composer), { body } = text, label = thread ? t("Reply") : t("Add a comment"), failure = unsent?.get(composer), cause = failure?.body === body ? failure.cause : undefined, status = statusOf(cause);
  // The page can have chosen another place than the person meant, and this is all that a screen reader says before they write.
  const spoken = [label, place && spotOf(place), place?.file].filter(Boolean).join(", ");
  const over = gone ? t("This thread is gone.") : !may ? thread ? t("You can’t reply here any more.") : t("You can’t comment here any more.") : undefined;
  const line = over ?? (conflict ? thread ? t("This reply was changed somewhere else.") : t("This comment was changed somewhere else.") : cause ? status === 400 && text.mentions.length ? t("Not sent. Somebody you named has another name now or can’t be named here. Delete the name and choose them again.") : status >= 500 ? t("Not sent. The server had a problem.") : status ? t("Not sent. Try again.") : t("Not sent. No answer from the server.")
    : unkept && !saved && body ? t("Your phone has no space left. This text is gone when the app closes.") : undefined);
  useEffect(() => { if (line) AccessibilityInfo.announceForAccessibility(line); }, [line]);
  // Android's sheet is a window of its own, and the system shows no keyboard for one that is not in front yet.
  useEffect(() => {
    if (!focus || Platform.OS !== "android") return;
    const timer = setTimeout(() => field.current?.focus(), 300);
    return () => clearTimeout(timer);
  }, [focus]);
  const mayType = target && !sending, maySend = mayType && !busy && !over && !conflict && body.trim() !== "";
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
  return (
    <View className="gap-2 px-4 pt-2 pb-2">
      {line && <Text className={`px-1 text-[13px]/[18px] ${over ? "text-text-secondary" : "text-destructive"}`}>{line}</Text>}
      {place && (
        <View className="flex-row items-center gap-2 pl-1">
          <View className="flex-1"><Spot file={place.file}>{spotOf(place)}</Spot></View>
          {place.leave && <Pressable accessibilityRole="button" accessibilityLabel={t("Comment on the whole artifact")} onPress={place.leave} className="size-11 items-center justify-center active:opacity-60"><Icon name="close" size={18} color="muted-foreground" /></Pressable>}
        </View>
      )}
      {conflict && !over && (
        <View className="flex-row flex-wrap gap-x-5 px-1">
          {[{ label: t("Send mine"), mine: true }, { label: t("Keep the other"), mine: false }].map(({ label, mine }) => (
            <Pressable key={label} accessibilityRole="button" disabled={sending || busy} onPress={() => void comments.decide(composer, mine)} className="min-h-12 justify-center active:opacity-60 disabled:opacity-64"><Text className="text-base font-medium text-foreground">{label}</Text></Pressable>
          ))}
        </View>
      )}
      {people.length > 0 && <People people={people} onChoose={name} />}
      <View className="flex-row items-end gap-1">
        {onPick && !over && <Pressable accessibilityRole="button" accessibilityLabel={t("Comment on a place")} disabled={!comments.moves(composer)} onPress={onPick} className="-ml-2 size-12 items-center justify-center rounded-full active:opacity-60 disabled:opacity-40"><Icon name="comment" color="text-secondary" /></Pressable>}
        {/* The space around the text belongs to the field, or long text would run under its border. So all of it takes the tap. */}
        <Pressable accessible={false} onPress={() => field.current?.focus()} className={`flex-1 flex-row items-end rounded-[26px] border py-3 pl-5 android:bg-bg-active ${focused ? "border-ring" : "border-border-field android:border-transparent"}`}>
          <TextInput ref={field} accessibilityLabel={spoken} placeholder={label} placeholderTextColorClassName="accent-muted-foreground" multiline autoFocus={focus && Platform.OS !== "android"} maxLength={COMMENT_LIMITS.body} value={body}
            // Without this the keyboard would close while the reply is on its way.
            onChangeText={next => {
              // The tap on "Send" makes an iPhone correct the last word, before this is drawn anew.
              if (!mayType || composer.getState().sending) return;
              composer.type(next);
              // What follows an erased text is one of its own, about the version on the screen.
              if (body.trim() && !next.trim()) void comments.decide(composer, false);
            }} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onSelectionChange={({ nativeEvent: { selection } }) => setCaret(selection.end)}
            className="max-h-35 flex-1 p-0 text-[16px] text-foreground" />
          <Pressable accessibilityRole="button" accessibilityLabel={t("Send")} aria-busy={sending} disabled={!maySend} onPress={() => void comments.send(composer)} className={`mx-1 -my-2 size-11 items-center justify-center rounded-full active:opacity-80 ${maySend ? "bg-foreground" : "ios:bg-bg-active"}`}>
            {sending ? <ActivityIndicator colorClassName="accent-text-secondary" /> : <Icon name="send" size={20} color={maySend ? "background" : "muted-foreground"} />}
          </Pressable>
        </Pressable>
      </View>
    </View>
  );
}
