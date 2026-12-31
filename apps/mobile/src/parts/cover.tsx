import { useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { useData, type Library, type Pictured } from "@/data";
import { fixedColor } from "@/theme";
import type { CoverQueue } from "./cover-queue";
import { Icon } from "./icon";
import { Picture } from "./picture";

export interface CoverProps {
  library: Library;
  artifact: Pictured;
  queue: CoverQueue;
  /** Each card asks at most once for each of these. */
  round: number;
  small?: "shelf" | "row";
}

/** What stands for each kind of artifact. */
export const kindIcons = { single: "browser", folder: "folder", document: "document" } as const;

/** The picture of an artifact's page, or its title if there is none. */
export function Cover({ library, artifact, queue, round, small }: CoverProps) {
  const { keptCover, loadCover } = useData();
  const { slug, title, kind, cover } = artifact;
  /** The last answer, and the round it belongs to. */
  const [found, setFound] = useState<{ cover?: string; round?: number; address?: string }>({});
  const kept = useMemo(() => keptCover(library, { ...artifact, slug, cover }), [keptCover, library, artifact, slug, cover]);
  const asked = found.cover === cover, address = asked ? found.address : kept, settled = asked && found.round === round;
  // A picture in memory shows shared data, which changes without a new version.
  const due = cover && !settled && (!address || address.startsWith("data:"));
  useEffect(() => {
    if (!due) return;
    return queue.want(slug, async signal => {
      // Without an answer the one that is there stays.
      const picture = await loadCover(library, artifact, signal).catch(() => address);
      if (!signal.aborted) setFound({ cover, round, address: picture });
    });
    // A new list brings new objects for the same artifacts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, cover, due, round, queue]);
  const corners = small ? "rounded-lg android:rounded-field" : "rounded-xl android:rounded-group";
  // Android's rows have the color that a cover has elsewhere.
  const ground = small === "row" ? "ios:bg-muted ios:dark:bg-tone android:bg-bg-active" : "bg-muted dark:bg-tone";
  return (
    // The shadow alone holds the picture. It has a view of its own, because the other one cuts off what is outside.
    <View className={`shadow-md ${corners}`}>
    <View className={`overflow-hidden ${ground} ${corners}`} style={{ aspectRatio: small ? 1.6 : 16 / 9.4 }}>
      {/* The server makes them 16 to 10. The top of a page says most. */}
      {/* One that the system cannot draw is as good as none. A file can also be gone by now, and then the card asks. */}
      {address && <Picture address={address} resizeMode="cover" style={{ width: "100%", aspectRatio: 1.6, backgroundColor: fixedColor("paper") }} onError={() => setFound({ cover, round: asked ? found.round : undefined })} />}
      {!address && !(due && !asked) && (
        <View className={small ? "flex-1 justify-between p-2.5" : "flex-1 justify-between p-4"}>
          <Icon name={kindIcons[kind]} size={small ? 16 : 20} color="text-secondary" />
          {!small && <Text numberOfLines={2} maxFontSizeMultiplier={1.5} className="text-lg font-semibold text-text-secondary">{title}</Text>}
        </View>
      )}
    </View>
    </View>
  );
}
