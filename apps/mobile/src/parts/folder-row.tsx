import { countText } from "@reslope/contracts/i18n";
import { memo, useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useData, type Artifact, type Folder } from "@/data";
import { t } from "@/i18n";
import { Cover, type CoverProps } from "./cover";
import { Icon } from "./icon";
import { rowClass, type Ends } from "./rows";

interface Props { folder: Folder; onPress: (folder: Folder) => void; pinned: boolean; onPin: () => void }
type RowProps = Pick<Props, "folder" | "onPress"> & Partial<Props> & Ends;

/** Opening the collection and pinning it have separate tap targets. What a search finds has no pin. */
export const FolderRow = memo(function FolderRow({ folder, first, last, onPress, pinned = false, onPin }: RowProps) {
  const { name, count } = folder, many = countText(t, count, "{n} artifact", "{n} artifacts");
  return (
    <View className={rowClass({ first, last })}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${name}, ${many}`} onPress={() => onPress(folder)}
        className="flex-1 flex-row items-center gap-3 py-2 active:opacity-60 android:py-2.5">
        <View className="size-10 items-center justify-center rounded-lg bg-bg-active android:rounded-xl"><Icon name="collections" size={24} color="text-secondary" /></View>
        <View className="flex-1">
          <Text numberOfLines={2} className="text-base/5.25 font-medium text-foreground">{name}</Text>
          <Text className="text-sm/4.75 text-muted-foreground">{many}</Text>
        </View>
      </Pressable>
      {onPin && <PinButton {...{ name, pinned, onPin }} />}
    </View>
  );
});

function PinButton({ name, pinned, onPin }: Pick<Props, "pinned" | "onPin"> & { name: string }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={pinned ? t("Unpin {name} from sidebar", { name }) : t("Pin {name} to sidebar", { name })}
      aria-selected={pinned} onPress={onPin} className="size-12 items-center justify-center rounded-full active:bg-bg-active">
      <Icon name={pinned ? "pin-off" : "pin"} size={20} color={pinned ? "accent-text" : "muted-foreground"} />
    </Pressable>
  );
}

/** How the sheets of the pile lie, the nearest one last. */
const lie = [{ transform: [{ translateX: "-5%" }, { rotate: "-5deg" }] }, { transform: [{ translateX: "5%" }, { rotate: "6deg" }] }, {}] as const;

type CardProps = Props & Pick<CoverProps, "library" | "queue" | "round"> & {
  half?: boolean;
  /** Its newest artifacts, if they came with those of the other collections. Without them the card asks for its own. */
  pile?: Artifact[];
  /** They may still come. */
  waits: boolean;
};

/** A collection is the card of an artifact with a pile in place of the picture: its newest ones, up to three. */
export const FolderCard = memo(function FolderCard({ folder, onPress, pinned, onPin, half, library, queue, round, pile, waits }: CardProps) {
  const { id, name, count } = folder, many = countText(t, count, "{n} artifact", "{n} artifacts"), { readArtifacts } = useData();
  const [newest, setNewest] = useState<Artifact[]>([]), shown = pile ?? newest, asks = count > 0 && !pile && !waits, sheets = Math.min(3, Math.max(1, count));
  useEffect(() => {
    if (!asks) return;
    const stop = new AbortController();
    void readArtifacts(library, 0, stop.signal, { folder: id }).then(answer => { if (answer.ok && !stop.signal.aborted) setNewest(answer.items.slice(0, 3)); }, () => {});
    return () => stop.abort();
  }, [readArtifacts, library, id, count, asks, round]);
  return (
    <View>
      <Pressable accessibilityRole="button" accessibilityLabel={`${name}, ${many}`} onPress={() => onPress(folder)} className="active:opacity-60">
        <View style={{ aspectRatio: 16 / 9.4 }}>
          {lie.slice(3 - sheets).map((style, place) => {
            const artifact = count ? shown[sheets - 1 - place] : undefined;
            return <View key={place} className="absolute inset-x-[9%] top-[9%]" style={style}>
              {artifact ? <Cover library={library} artifact={artifact} queue={queue} round={round} small="shelf" />
                : <View className="items-center justify-center rounded-lg bg-muted shadow-md dark:bg-tone" style={{ aspectRatio: 1.6 }}>{place === sheets - 1 && <Icon name="collections" color="text-secondary" />}</View>}
            </View>;
          })}
        </View>
        <View className="mt-1 min-h-12 justify-center pr-11">
          <Text numberOfLines={2} className={`font-medium text-foreground ${half ? "text-md" : "text-lg/5.75"}`}>{name}</Text>
          <Text numberOfLines={1} className="text-sm text-muted-foreground">{many}</Text>
        </View>
      </Pressable>
      <View className="absolute -right-2 bottom-0"><PinButton {...{ name, pinned, onPin }} /></View>
    </View>
  );
});
