import { countText } from "@reslope/contracts/i18n";
import { memo } from "react";
import { Pressable, Text, View } from "react-native";
import type { Folder } from "@/data";
import { t } from "@/i18n";
import { Icon } from "./icon";
import { rowClass, type Ends } from "./rows";

interface Props extends Ends { folder: Folder; onPress: (folder: Folder) => void; pinned: boolean; onPin: () => void }

/** Opening the collection and pinning it have separate tap targets. */
export const FolderRow = memo(function FolderRow({ folder, first, last, onPress, pinned, onPin }: Props) {
  const { name, count } = folder, many = countText(t, count, "{n} artifact", "{n} artifacts");
  return (
    <View className={rowClass({ first, last })}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${name}, ${many}`} onPress={() => onPress(folder)}
        className="flex-1 flex-row items-center gap-3 py-2 active:opacity-60 android:py-2.5">
        <View className="size-10 items-center justify-center rounded-lg bg-bg-active android:rounded-xl"><Icon name="collections" size={22} color="text-secondary" /></View>
        <View className="flex-1">
          <Text numberOfLines={2} className="text-base/[21px] font-medium text-foreground">{name}</Text>
          <Text className="text-[14px]/[19px] text-muted-foreground">{many}</Text>
        </View>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={pinned ? t("Unpin {name} from sidebar", { name }) : t("Pin {name} to sidebar", { name })}
        aria-selected={pinned} onPress={onPin} className="size-12 items-center justify-center rounded-full active:bg-bg-active">
        <Icon name={pinned ? "pin-off" : "pin"} size={21} color={pinned ? "accent-text" : "muted-foreground"} />
      </Pressable>
    </View>
  );
});
