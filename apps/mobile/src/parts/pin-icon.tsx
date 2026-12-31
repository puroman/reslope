import { participantTone } from "@reslope/contracts/directory";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useData, type Artifact, type Library } from "@/data";
import { useColors, type Colors } from "@/theme";
import { kindIcons } from "./cover";
import type { CoverQueue } from "./cover-queue";
import { Icon } from "./icon";
import { Picture } from "./picture";

const size = 21;

/** The icon that an artifact brings itself, or the first letter of its title. Give it a `key` of the account, the slug and the icon's version. */
export function PinIcon({ library, artifact, queue }: { library: Library; artifact: Artifact; queue: CoverQueue }) {
  const { keptIcon, loadIcon } = useData(), colors = useColors(), { slug, title, kind, icon } = artifact;
  const [address, show] = useState(() => keptIcon(library, artifact));
  useEffect(() => {
    if (!icon || address) return;
    return queue.want(slug, async signal => {
      const picture = await loadIcon(library, artifact, signal).catch(() => undefined);
      if (!signal.aborted) show(picture);
    });
    // Once for each time that it appears. A new list brings new objects for the same artifacts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (address) return <Picture address={address} resizeMode="contain" style={{ width: size, height: size }} onError={() => show(undefined)} />;
  const letter = /^[\p{L}\p{N}]/u.exec(title.trim())?.[0].toUpperCase();
  return letter ? (
    <View aria-hidden className="items-center justify-center rounded-md" style={{ width: size, height: size, backgroundColor: colors[`avatar-${participantTone(slug)}` as keyof Colors] }}>
      <Text allowFontScaling={false} numberOfLines={1} className="text-[12px]/[16px] font-bold text-on-avatar">{letter}</Text>
    </View>
  ) : <Icon name={kindIcons[kind]} size={size} color="accent-text" />;
}
