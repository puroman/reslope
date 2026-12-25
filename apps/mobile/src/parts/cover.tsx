import { useEffect, useMemo, useState } from "react";
import { Image, Text, View } from "react-native";
import { useData, type Artifact, type Library } from "@/data";
import type { CoverQueue } from "./cover-queue";
import { Icon } from "./icon";

export interface CoverProps {
  library: Library;
  artifact: Artifact;
  queue: CoverQueue;
  /** A picture that did not come is asked for again when this changes. */
  round: number;
  small?: boolean;
}

const icons = { single: "browser", folder: "folder", document: "document" } as const;

/** The picture of an artifact's page, or its title if there is none. The only place that shows a picture: it takes addresses
    on this phone, so nothing here can ask a server. */
export function Cover({ library, artifact, queue, round, small }: CoverProps) {
  const { keptCover, loadCover } = useData();
  const { slug, title, kind, cover } = artifact;
  const [found, setFound] = useState<{ cover?: string; address?: string }>({});
  const kept = useMemo(() => keptCover(library, { ...artifact, slug, cover }), [keptCover, library, artifact, slug, cover]);
  const asked = found.cover === cover, address = asked ? found.address : kept;
  useEffect(() => {
    if (!cover || address) return;
    return queue.want(slug, async signal => {
      const picture = await loadCover(library, artifact, signal);
      if (!signal.aborted) setFound({ cover, address: picture });
    });
    // A new list brings new objects for the same artifacts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, cover, address, round, queue]);
  const corners = small ? "rounded-lg android:rounded-[14px]" : "rounded-xl android:rounded-[20px]";
  return (
    <View className={`overflow-hidden bg-muted dark:bg-tone ${corners}`} style={{ aspectRatio: small ? 1.6 : 16 / 9.4 }}>
      {/* The server makes them 16 to 10. The top of a page says most. */}
      {address && <Image source={{ uri: address }} resizeMode="cover" resizeMethod="resize" fadeDuration={0} style={{ width: "100%", aspectRatio: 1.6, backgroundColor: "#ffffff" }} onError={() => setFound({ cover })} />}
      {!address && (asked || !cover) && (
        <View className={small ? "flex-1 justify-between p-2.5" : "flex-1 justify-between p-4"}>
          <Icon name={icons[kind]} size={small ? 16 : 20} color="text-secondary" />
          {!small && <Text numberOfLines={2} maxFontSizeMultiplier={1.5} className="text-lg font-semibold text-text-secondary">{title}</Text>}
        </View>
      )}
      <View className={`absolute inset-0 border border-border dark:border-white/18 android:border-0 ${corners}`} />
    </View>
  );
}
