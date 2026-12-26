import { COMMENT_LIMITS, type CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import type { Composer } from "@reslope/ui/comments/core/composer";
import { statusOf, type DiscussionFeed } from "@reslope/ui/comments/core/feed";
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentRef } from "react";
import { AccessibilityInfo, ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { t } from "@/i18n";
import { Icon } from "@/parts/icon";
import type { createComments } from "@/screens/comments";

interface Props {
  comments: ReturnType<typeof createComments>;
  composer: Composer;
  thread: CommentThreadDetail;
  feed: DiscussionFeed;
  /** Somebody has deleted the thread. */
  gone: boolean;
}

/** What the person answers in a thread. It is kept as it is typed. Where they may not answer any more it can still be copied. */
export function ReplyField({ comments, composer, thread: { thread: { id }, permissions }, feed, gone }: Props) {
  const { target, text, sending, saved, conflict } = useSyncExternalStore(composer.subscribe, composer.getState), { busy } = useSyncExternalStore(feed.subscribe, feed.getState);
  const { unsent, unkept } = useSyncExternalStore(comments.subscribe, comments.now), field = useRef<ComponentRef<typeof TextInput>>(null), [focused, setFocused] = useState(false);
  // A reply to another thread can still be on its way.
  const body = target && target.kind !== "create" && target.thread.thread.id === id ? text.body : "", cause = unsent?.threadId === id ? unsent.cause : undefined, status = statusOf(cause);
  const over = gone || status === 404 ? t("This thread is gone.") : !permissions.canReply || status === 403 ? t("You can’t reply here any more.") : undefined;
  const line = over ?? (conflict ? t("This reply was changed somewhere else.") : cause ? status && status !== 409 ? t("Not sent. The server had a problem.") : status ? t("Not sent. Try again.") : t("Not sent. No answer from the server.")
    : unkept && !saved && body ? t("Your phone has no space left. This text is gone when the app closes.") : undefined);
  useEffect(() => { if (line) AccessibilityInfo.announceForAccessibility(line); }, [line]);
  const mayType = target && !sending, maySend = mayType && !busy && !over && !conflict && body.trim() !== "";
  return (
    <View className="gap-2 px-4 pt-2 pb-2">
      {line && <Text className={`px-1 text-[13px]/[18px] ${over ? "text-text-secondary" : "text-destructive"}`}>{line}</Text>}
      {conflict && !over && (
        <View className="flex-row flex-wrap gap-x-5 px-1">
          {[{ label: t("Send mine"), mine: true }, { label: t("Keep the other"), mine: false }].map(({ label, mine }) => (
            <Pressable key={label} accessibilityRole="button" disabled={sending || busy} onPress={() => void comments.decide(mine)} className="min-h-12 justify-center active:opacity-60 disabled:opacity-64"><Text className="text-base font-medium text-foreground">{label}</Text></Pressable>
          ))}
        </View>
      )}
      {/* The space around the text belongs to the field, or long text would run under its border. So all of it takes the tap. */}
      <Pressable accessible={false} onPress={() => field.current?.focus()} className={`flex-row items-end rounded-[26px] border py-3 pl-5 android:bg-bg-active ${focused ? "border-ring" : "border-border-field android:border-transparent"}`}>
        <TextInput ref={field} accessibilityLabel={t("Reply")} placeholder={t("Reply")} placeholderTextColorClassName="accent-muted-foreground" multiline maxLength={COMMENT_LIMITS.body} value={body}
          // Without this the keyboard would close while the reply is on its way.
          onChangeText={next => { if (mayType) composer.type(next); }} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          className="max-h-35 flex-1 p-0 text-[16px] text-foreground" />
        <Pressable accessibilityRole="button" accessibilityLabel={t("Send")} aria-busy={sending} disabled={!maySend} onPress={() => void comments.send()} className={`mx-1 -my-2 size-11 items-center justify-center rounded-full active:opacity-80 ${maySend ? "bg-foreground" : "ios:bg-bg-active"}`}>
          {sending ? <ActivityIndicator colorClassName="accent-text-secondary" /> : <Icon name="send" size={20} color={maySend ? "background" : "muted-foreground"} />}
        </Pressable>
      </Pressable>
    </View>
  );
}
