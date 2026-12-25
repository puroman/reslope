import { countText } from "@reslope/contracts/i18n";
import { memo } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import type { Folder } from "@/data";
import { t } from "@/i18n";
import { Icon } from "./icon";

interface Props { folder: Folder; first: boolean; last: boolean; onPress: (folder: Folder) => void }

/** A folder in a list of them: from side to side on an iPhone, and one block with round ends on Android. */
export const FolderRow = memo(function FolderRow({ folder, first, last, onPress }: Props) {
  const { name, count } = folder, many = countText(t, count, "{n} artifact", "{n} artifacts");
  const ends = `${first ? "android:rounded-t-[20px]" : ""} ${last ? "android:rounded-b-[20px]" : ""}`;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${name}, ${many}`} onPress={() => onPress(folder)}
      className={`flex-row items-center gap-3 px-4 py-2 active:bg-bg-active android:mx-4 android:rounded-[4px] android:bg-tone android:py-2.5 ${ends}`}>
      <View className="size-10 items-center justify-center rounded-lg bg-bg-active android:rounded-xl"><Icon name="folder" size={22} color="text-secondary" /></View>
      <View className="flex-1">
        <Text numberOfLines={2} className="text-base/[21px] font-medium text-foreground">{name}</Text>
        <Text className="text-[14px]/[19px] text-muted-foreground">{many}</Text>
      </View>
      {Platform.OS === "ios" && <Icon name="forward" size={16} color="muted-foreground" />}
    </Pressable>
  );
});

export const FolderGap = () => <View className="h-px bg-border android:h-0.5 android:bg-transparent" />;
