import type { CommentAttachment } from "@reslope/contracts/discussions/contracts";
import type { Composer } from "@reslope/ui/comments/core/composer";
import { inOrder, type Upload } from "@reslope/ui/comments/core/images";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { t } from "@/i18n";
import { Icon } from "@/parts/icon";
import { Picture } from "@/parts/picture";
import type { createComments } from "@/screens/comments";

type Discussions = ReturnType<typeof createComments>;

interface Props {
  comments: Discussions;
  composer: Composer;
  images: CommentAttachment[];
  uploads: Upload[];
  /** The comment is being sent. */
  disabled: boolean;
  /** Without it the person can choose none now. */
  onAdd?: (instead: CommentAttachment) => Promise<void>;
}

/** The pictures of what the person writes, in one row that scrolls. */
export function Pictures({ comments, composer, images, uploads, disabled, onAdd }: Props) {
  const row = useRef<ComponentRef<typeof ScrollView>>(null), count = images.length + uploads.length, had = useRef(count);
  // A new one comes at the end, perhaps out of sight.
  function onSize() {
    if (count > had.current) row.current?.scrollToEnd();
    had.current = count;
  }
  return (
    <ScrollView ref={row} horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" onContentSizeChange={onSize} className="-mt-1 mr-2.5 mb-2 -ml-2.5 grow-0 rounded-2xl" contentContainerClassName="gap-2">
      {inOrder(images, uploads).map(each => "percent" in each
        ? <Tile key={each.id} address={comments.sentFrom(each.id)} busy={!each.problem} again={each.problem ? t("Try again") : undefined} onAgain={disabled ? undefined : () => composer.retryUpload(each.id)} onRemove={disabled ? undefined : () => composer.cancelUpload(each.id)} />
        : <Kept key={each.id} image={each} comments={comments} onAgain={onAdd && (() => void onAdd(each))} onRemove={disabled ? undefined : () => composer.removeImage(each)} />)}
    </ScrollView>
  );
}

/** One that the server has, or had. */
function Kept({ image: { id }, comments: { addressOf, isGone }, onAgain, onRemove }: { image: CommentAttachment; comments: Discussions; onAgain?: () => void; onRemove?: () => void }) {
  const [found, setFound] = useState<{ address?: string }>(), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const stop = new AbortController();
    void addressOf(id, stop.signal).catch(() => undefined).then(address => { if (!stop.signal.aborted) setFound({ address }); });
    return () => stop.abort();
  }, [id, addressOf, attempt]);
  if (isGone(id)) return <Tile again={t("Add the picture again")} onAgain={onAgain} onRemove={onRemove} />;
  return <Tile address={found?.address} busy={!found} again={found && !found.address ? t("Try again") : undefined} onAgain={() => { setFound(undefined); setAttempt(attempt + 1); }} onRemove={onRemove} onError={() => setFound({})} />;
}

function Tile({ address, busy, again, onAgain, onRemove, onError }: { address?: string; busy?: boolean; /** What a tap on it does. */ again?: string; onAgain?: () => void; onRemove?: () => void; onError?: () => void }) {
  const isWide = useWindowDimensions().fontScale > 1.3 && again;
  return (
    <View className={`h-22 overflow-hidden rounded-2xl border border-border bg-background android:h-24 ${isWide ? "w-33" : "w-22 android:w-24"}`}>
      {address && <Picture address={address} resizeMode="cover" onError={onError} style={{ width: "100%", height: "100%", backgroundColor: "#ffffff" }} />}
      {again ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`${t("Picture")}, ${again}`} disabled={!onAgain} onPress={onAgain} className="absolute inset-0 justify-end px-1.5 pb-2 active:opacity-60" style={address ? { backgroundColor: "#0000009e" } : undefined}>
          <Text maxFontSizeMultiplier={1.4} className={`text-center text-[13px]/[16px] font-semibold ${address ? "text-white" : "text-foreground"}`}>{again}</Text>
        </Pressable>
      ) : (
        <View accessible accessibilityRole="image" accessibilityLabel={busy ? `${t("Picture")}, ${t("Loading…")}` : t("Picture")} className="absolute inset-0 items-center justify-center" style={busy && address ? { backgroundColor: "#00000073" } : undefined}>
          {busy && <ActivityIndicator colorClassName={address ? "accent-white" : "accent-text-secondary"} />}
        </View>
      )}
      <Pressable accessibilityRole="button" accessibilityLabel={t("Remove picture")} disabled={!onRemove} onPress={onRemove} className="absolute top-0 right-0 size-11 items-end p-1.5 active:opacity-60 disabled:opacity-40 android:size-12">
        <View className="size-6 items-center justify-center rounded-full" style={{ backgroundColor: "#000000cc" }}><Icon name="close" size={14} color="on-avatar" /></View>
      </Pressable>
    </View>
  );
}
