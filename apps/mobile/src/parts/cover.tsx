import { useIllustratedCovers } from "./cover-preference";
import { Icon } from "./icon";
import { useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { useData, type Library, type Pictured } from "@/data";
import type { CoverQueue } from "./cover-queue";
import { t } from "@/i18n";
import { coverDesign, coverType, coverNames } from "@reslope/contracts/covers";
import { Picture } from "./picture";

export interface CoverProps {
  library: Library;
  artifact: Pictured;
  queue: CoverQueue;
  /** Each card asks at most once for each of these. */
  round: number;
  small?: "shelf" | "row";
}

const icons = { single: "browser", folder: "folder", document: "document" } as const;

function Drawing({ artifact }: { artifact: Pictured }) {
  const [width, resize] = useState(0);
  const scale = width / 384;
  const { jacket, title } = artifact;
  const template = jacket?.template ?? coverType(artifact);
  const { layers } = useMemo(() => coverDesign({
    ...jacket, template, headline: jacket?.headline || title, summary: jacket?.summary || t(coverNames[template]),
  }, artifact.slug), [artifact.slug, jacket, template, title]);
  return <View aria-hidden pointerEvents="none" onLayout={event => resize(event.nativeEvent.layout.width)}
    style={{ flex: 1 }}>
    {width > 0 && layers.map((item, index) => "text" in item
      ? width >= 120 && <Text key={index} numberOfLines={1} allowFontScaling={false} style={{
        position: "absolute", left: item.x * scale, top: (item.y - item.size) * scale, width: item.width * scale,
        fontSize: item.size * scale, lineHeight: item.size * 1.2 * scale, letterSpacing: item.spacing * scale,
        fontWeight: item.weight === 700 ? "700" : "500", color: item.color, includeFontPadding: false,
      }}>{item.text}</Text>
      : (!item.compact || width < 120) && <View key={index} style={{
        position: "absolute", left: item.x * scale, top: item.y * scale, width: item.width * scale,
        height: item.height * scale, borderRadius: item.radius * scale, backgroundColor: item.color,
        boxShadow: item.shadow ? "0 2px 4px #10082233" : undefined,
        transform: [{ rotate: `${item.angle}deg` }],
      }} />)}
  </View>;
}

/** The picture of an artifact's page, or its title if there is none. */
export function Cover({ library, artifact, queue, round, small }: CoverProps) {
  const { keptCover, loadCover } = useData();
  const illustrated = useIllustratedCovers(library);
  const { slug, kind, title } = artifact;
  const cover = illustrated && artifact.illustrated ? undefined : artifact.cover;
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
  if (illustrated && !address) return <View style={{ aspectRatio: small ? 1.6 : 16 / 9.4 }}><Drawing artifact={artifact} /></View>;
  const corners = small ? "rounded-lg android:rounded-[14px]" : "rounded-xl android:rounded-[20px]";
  // Android's rows have the color that a cover has elsewhere.
  const ground = small === "row" ? "ios:bg-muted ios:dark:bg-tone android:bg-bg-active" : "bg-muted dark:bg-tone";
  return (
    <View className={`overflow-hidden ${ground} ${corners}`} style={{ aspectRatio: small ? 1.6 : 16 / 9.4 }}>
      {/* The server makes them 16 to 10. The top of a page says most. */}
      {/* One that the system cannot draw is as good as none. A file can also be gone by now, and then the card asks. */}
      {address && <Picture address={address} resizeMode="cover" style={{ width: "100%", aspectRatio: 1.6, backgroundColor: "#ffffff" }} onError={() => setFound({ cover, round: asked ? found.round : undefined })} />}
      {!address && !(due && !asked) && (
        <View className={small ? "flex-1 justify-between p-2.5" : "flex-1 justify-between p-4"}>
          <Icon name={icons[kind]} size={small ? 16 : 20} color="text-secondary" />
          {!small && <Text numberOfLines={2} maxFontSizeMultiplier={1.5} className="text-lg font-semibold text-text-secondary">{title}</Text>}
        </View>
      )}
      <View className={`absolute inset-0 border border-border dark:border-white/18 android:border-0 ${corners}`} />
    </View>
  );
}
