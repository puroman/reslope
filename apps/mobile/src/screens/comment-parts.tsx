import { participantTone } from "@reslope/contracts/directory";
import { countText } from "@reslope/contracts/i18n";
import type { CommentAnchor, CommentMessage, CommentThread } from "@reslope/contracts/discussions/contracts";
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { t } from "@/i18n";

const tones = ["bg-avatar-0", "bg-avatar-1", "bg-avatar-2", "bg-avatar-3", "bg-avatar-4", "bg-avatar-5", "bg-avatar-6", "bg-avatar-7"];
/** A quote can be long, and only one line of it is shown, without the characters that change the direction of what follows. */
const oneLine = (text: string) => text.slice(0, 300).replace(/[\s\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu, " ").trim();

/** The place in the artifact that a comment is about. Nothing if it is about all of it. */
export function spotOf({ anchor, context }: Pick<CommentThread, "anchor"> & Partial<CommentThread>) {
  if (anchor.kind === "document") return;
  const quote = anchor.kind === "image" ? undefined : anchor.quote, excerpt: unknown = context?.excerpt;
  return oneLine(typeof excerpt === "string" ? excerpt : "") || oneLine(quote?.exact ?? "")
    || (anchor.kind === "pdf" ? t("Page {page}", { page: anchor.page }) : t("Part of the page"));
}

/** What a new comment is about, if that is not the whole artifact. */
export const aboutOf = (anchor: CommentAnchor) => spotOf({ anchor }) ?? oneLine(anchor.filePath);

/** Who wrote something. The reader has "(you)" behind the name, as on the web, so that nobody else can pass for them. */
export function authorOf(message: CommentMessage | undefined, reader?: string | null) {
  const name = message?.authorDisplayName || t("Participant"), you = message && message.authorUserId === reader ? t("(you)") : "";
  return { id: message?.authorUserId, name, you, spoken: you ? `${name} ${you}` : name };
}

export function picturesOf(message?: CommentMessage) {
  const count = message?.attachments?.length ?? 0;
  return count > 0 && countText(t, count, "Picture", "{n} pictures");
}

/** The place in the artifact, in one line. */
export const Spot = ({ children }: { children: string }) => (
  <View className="border-l-2 border-brand pl-2"><Text numberOfLines={1} className="text-[14px]/[20px] text-text-secondary">{children}</Text></View>
);

export const Initial = ({ id, name }: { id?: string; name: string }) => (
  <View className={`size-8 items-center justify-center rounded-full ${tones[participantTone(id ?? name)]}`}>
    <Text allowFontScaling={false} className="text-[13px]/[18px] font-medium text-on-avatar">{[...name][0]!.toUpperCase()}</Text>
  </View>
);

/** The initial of who wrote something, with what they wrote beside it. */
export function Beside({ id, name, children }: { id?: string; name: string; children: ReactNode }) {
  return (
    <>
      <Initial id={id} name={name} />
      <View className="flex-1 gap-1">{children}</View>
    </>
  );
}

export function Author({ name, you, when, unread }: { name: string; you: string; when: string; unread?: boolean }) {
  return (
    <View className="flex-row items-center gap-2">
      <Text numberOfLines={1} className="shrink text-[15px]/[20px] font-medium text-foreground">{name}</Text>
      {you !== "" && <Text className="text-[15px]/[20px] text-foreground">{you}</Text>}
      <Text className="text-[13px]/[18px] text-text-secondary">{when}</Text>
      {unread && <View className="ml-auto size-2.5 rounded-full bg-brand" />}
    </View>
  );
}
