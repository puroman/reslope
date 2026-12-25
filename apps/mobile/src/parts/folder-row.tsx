import { countText } from "@reslope/contracts/i18n";
import { memo } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import type { Folder } from "@/data";
import { t } from "@/i18n";
import { Icon } from "./icon";
import { rowClass, type Ends } from "./rows";

interface Props extends Ends { folder: Folder; onPress: (folder: Folder) => void }

/** A folder in a list of them. */
export const FolderRow = memo(function FolderRow({ folder, first, last, onPress }: Props) {
  const { name, count } = folder, many = countText(t, count, "{n} artifact", "{n} artifacts");
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${name}, ${many}`} onPress={() => onPress(folder)}
      className={`${rowClass({ first, last })} py-2 android:py-2.5`}>
      <View className="size-10 items-center justify-center rounded-lg bg-bg-active android:rounded-xl"><Icon name="folder" size={22} color="text-secondary" /></View>
      <View className="flex-1">
        <Text numberOfLines={2} className="text-base/[21px] font-medium text-foreground">{name}</Text>
        <Text className="text-[14px]/[19px] text-muted-foreground">{many}</Text>
      </View>
      {Platform.OS === "ios" && <Icon name="forward" size={16} color="muted-foreground" />}
    </Pressable>
  );
});
