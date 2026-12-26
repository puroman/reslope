import { cleanName } from "@reslope/connections/names";
import type { CommentAttachment } from "@reslope/contracts/discussions/contracts";
import { useEffect, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import type { CommentServer } from "@/data";
import { t } from "@/i18n";
import { Picture } from "@/parts/picture";

export type LoadPicture = CommentServer["picture"];

/** A picture in a comment, while that is `near`. It has its place before it comes. One that does not come or cannot be drawn is a word. */
export function Attached({ picture: { id, name, width, height }, near, load }: { picture: CommentAttachment; near: boolean; load: LoadPicture }) {
  const [found, setFound] = useState<{ address?: string }>();
  useEffect(() => {
    if (!near) return;
    const stop = new AbortController();
    void load(id, stop.signal).catch(() => undefined).then(address => { if (!stop.signal.aborted) setFound({ address }); });
    return () => {
      stop.abort();
      // The word stays, so that nothing moves.
      setFound(before => before?.address ? undefined : before);
    };
  }, [id, near, load]);
  if (found && !found.address) return <Text className="text-[13px]/[18px] text-text-secondary">{t("Picture")}</Text>;
  const scale = Math.min(1, 280 / width, 320 / height);
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={[t("Picture"), cleanName(name)].filter(Boolean).join(", ")} className="mt-1 min-h-11 max-w-full min-w-11 justify-center overflow-hidden rounded-lg border border-border bg-muted dark:bg-tone" style={{ width: width * scale, height: height * scale }}>
      {found?.address ? <Picture address={found.address} resizeMode="contain" style={{ width: "100%", height: "100%", backgroundColor: "#ffffff" }} onError={() => setFound({})} />
        : near && <ActivityIndicator colorClassName="accent-text-secondary" />}
    </View>
  );
}
